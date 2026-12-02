#!/usr/bin/env python3
"""追踪链门禁。

校验 `docs/traceability.json` 与契约：
- 编号唯一且格式正确（F/WF/SM/CMP/API/AC）；
- 引用双向一致，无断链、无孤儿条目；
- 每个 API 与 `contracts/openapi.yaml` 的 operationId、方法、路径、权限完全一致；
- 契约中的每个操作都有追踪记录，追踪记录中的每个 API 都在契约中；
- 受保护的端点均被 RBAC 工作流覆盖；
- 每条工作流要么绑定状态机，要么给出机器可校验的无状态机理由码；
- `covered` 的后端验收必须绑定 pytest nodeid，并在 JUnit 报告中有实际通过记录；
- `covered` 的前端验收必须绑定 CI 实际执行的前端测试文件；提供 Web JUnit 时必须实际通过；
- `gate` 的验收标准必须绑定由 CI 工作流实际执行的仓库脚本。
"""

from __future__ import annotations

import argparse
import json
import re
import sys
import xml.etree.ElementTree as ET
from dataclasses import dataclass
from dataclasses import field as dataclass_field
from pathlib import Path
from typing import Any, cast

from contract_lib import PERMISSIONS, ROOT, Operation, iter_operations, load_contract

TRACEABILITY_PATH = ROOT / "docs" / "traceability.json"
JUNIT_PATH = ROOT / "reports" / "junit.xml"
CI_WORKFLOW_PATH = ROOT / ".github" / "workflows" / "ci.yml"
NIGHTLY_WORKFLOW_PATH = ROOT / ".github" / "workflows" / "nightly.yml"
SECTIONS: dict[str, str] = {
    "features": "F",
    "workflows": "WF",
    "state_machines": "SM",
    "components": "CMP",
    "apis": "API",
    "acceptance_criteria": "AC",
}
TRANSITION_PERMISSIONS = PERMISSIONS | {"system"}
TEST_STATUSES = {"covered", "gate", "planned", "pending_milestone"}
PRIORITIES = {"P0", "P1", "P2"}
PENDING_MILESTONES = {"M3", "M4", "M5"}
NO_STATE_MACHINE_REASONS = frozenset(
    {
        "CROSS_CUTTING_GUARD",
        "CONFIG_CRUD",
        "TAXONOMY_CRUD",
        "READ_MODEL",
        "SCHEMA_READ",
        "HEALTH_PROBE",
    }
)
# 后端依靠 JUnit 对账具体 nodeid；前端只能校验引用文件及对应执行入口真实存在。
PYTEST_NODEID_PATTERN = re.compile(r"^backend/tests/.+\.py::.+$")
WEB_TEST_PATTERN = re.compile(
    r"^web/(?:.+/__tests__/.+\.test\.ts|tests/e2e/.+\.spec\.ts)(?:::.+)?$"
)


def _load_document(errors: list[str]) -> dict[str, Any]:
    if not TRACEABILITY_PATH.is_file():
        errors.append(f"缺少 {TRACEABILITY_PATH.relative_to(ROOT)}")
        return {}
    try:
        loaded = json.loads(TRACEABILITY_PATH.read_text(encoding="utf-8"))
    except json.JSONDecodeError as exc:
        errors.append(f"docs/traceability.json 不是合法 JSON: {exc}")
        return {}
    if not isinstance(loaded, dict):
        errors.append("docs/traceability.json 顶层必须是对象")
        return {}
    return cast(dict[str, Any], loaded)


def _section(document: dict[str, Any], name: str, errors: list[str]) -> list[dict[str, Any]]:
    value = document.get(name)
    if not isinstance(value, list):
        errors.append(f"{name}: 必须是数组")
        return []
    items: list[dict[str, Any]] = []
    for index, item in enumerate(value):
        if not isinstance(item, dict):
            errors.append(f"{name}[{index}]: 必须是对象")
            continue
        items.append(cast(dict[str, Any], item))
    return items


def _index(
    items: list[dict[str, Any]], prefix: str, section: str, errors: list[str]
) -> dict[str, dict[str, Any]]:
    pattern = re.compile(rf"^{prefix}-\d{{3,}}$")
    result: dict[str, dict[str, Any]] = {}
    for item in items:
        item_id = item.get("id")
        if not isinstance(item_id, str) or not pattern.fullmatch(item_id):
            errors.append(f"{section}: 非法 id {item_id!r}，应形如 {prefix}-001（至少 3 位数字）")
            continue
        if item_id in result:
            errors.append(f"{section}: id 重复 {item_id}")
            continue
        result[item_id] = item
    return result


def _text(item: dict[str, Any], field: str, owner: str, errors: list[str]) -> str:
    value = item.get(field)
    if not isinstance(value, str) or not value.strip():
        errors.append(f"{owner}: 缺少非空字符串字段 {field}")
        return ""
    return value


def _string_list(
    item: dict[str, Any],
    field: str,
    owner: str,
    errors: list[str],
    *,
    allow_empty: bool = False,
) -> list[str]:
    value = item.get(field)
    if not isinstance(value, list):
        errors.append(f"{owner}: 字段 {field} 必须是数组")
        return []
    result: list[str] = []
    for entry in value:
        if not isinstance(entry, str) or not entry:
            errors.append(f"{owner}: 字段 {field} 含非法条目 {entry!r}")
            continue
        if entry in result:
            errors.append(f"{owner}: 字段 {field} 重复引用 {entry}")
        result.append(entry)
    if not result and not allow_empty:
        errors.append(f"{owner}: 字段 {field} 不能为空")
    return result


def _check_refs(
    owner: str, field: str, refs: list[str], index: dict[str, dict[str, Any]], errors: list[str]
) -> None:
    for ref in refs:
        if ref not in index:
            errors.append(f"{owner}: {field} 引用了不存在的 {ref}")


def _display_path(path: Path) -> str:
    """优先展示仓库内相对路径，仓库外路径（如 --junit /tmp/x.xml）保留绝对路径。"""
    try:
        return str(path.relative_to(ROOT))
    except ValueError:
        return str(path)


def _candidate_nodeids(testcase: ET.Element) -> set[str]:
    """把 JUnit testcase 转换为可能的 pytest nodeid。

    pytest 的 classname 形如 `backend.tests.test_errors`，转换为
    `backend/tests/test_errors.py::test_name`；若 JUnit 提供 file 属性则一并使用。
    类方法测试同时生成 `file::Class::method` 候选。
    """
    name = testcase.get("name", "")
    classname = testcase.get("classname", "")
    file_attr = testcase.get("file", "")
    parts = [part for part in classname.split(".") if part]
    candidates: set[str] = set()

    if file_attr and name:
        candidates.add(f"{file_attr}::{name}")
        if parts and parts[-1][:1].isupper():
            candidates.add(f"{file_attr}::{parts[-1]}::{name}")
    if parts and name:
        candidates.add("/".join(parts) + f".py::{name}")
        if len(parts) >= 2 and parts[-1][:1].isupper():
            candidates.add("/".join(parts[:-1]) + f".py::{parts[-1]}::{name}")
    return {candidate for candidate in candidates if candidate}


@dataclass(frozen=True)
class JUnitResult:
    """JUnit 对账所需的执行结果。"""

    executed: dict[str, list[bool]] = dataclass_field(default_factory=dict)
    testcase_count: int = 0
    skipped: tuple[str, ...] = ()


def _testcase_passed(testcase: ET.Element) -> bool:
    """失败、错误或被跳过的 testcase 都不算真正执行通过。"""
    return all(testcase.find(tag) is None for tag in ("failure", "error", "skipped"))


def _testcase_label(testcase: ET.Element) -> str:
    classname = testcase.get("classname", "")
    name = testcase.get("name", "")
    return f"{classname}::{name}" if classname else name


def _load_junit(path: Path, errors: list[str]) -> JUnitResult:
    if not path.is_file():
        errors.append(
            f"缺少 JUnit 报告 {_display_path(path)}；先运行 make test 或 "
            "pytest --junitxml=reports/junit.xml"
        )
        return JUnitResult()
    try:
        root = ET.parse(path).getroot()
    except ET.ParseError as exc:
        errors.append(f"JUnit 报告解析失败 {_display_path(path)}: {exc}")
        return JUnitResult()

    executed: dict[str, list[bool]] = {}
    skipped: list[str] = []
    testcase_count = 0
    for testcase in root.iter("testcase"):
        testcase_count += 1
        if testcase.find("skipped") is not None:
            skipped.append(_testcase_label(testcase))
        passed = _testcase_passed(testcase)
        for nodeid in _candidate_nodeids(testcase):
            executed.setdefault(nodeid, []).append(passed)
    if not executed:
        errors.append(f"JUnit 报告 {_display_path(path)} 中没有可对账的 testcase")
    return JUnitResult(
        executed=executed,
        testcase_count=testcase_count,
        skipped=tuple(skipped),
    )


def load_web_junit(path: Path, errors: list[str]) -> dict[str, list[bool]]:
    """把 Playwright JUnit testcase 映射为 traceability 的 Web E2E nodeid。"""
    if not path.is_file():
        errors.append(f"缺少 Web JUnit 报告 {_display_path(path)}；先运行 pnpm test:e2e")
        return {}
    try:
        root = ET.parse(path).getroot()
    except ET.ParseError as exc:
        errors.append(f"Web JUnit 报告解析失败 {_display_path(path)}: {exc}")
        return {}

    executed: dict[str, list[bool]] = {}
    for testcase in root.iter("testcase"):
        name = testcase.get("name", "")
        classname = testcase.get("classname", "")
        if not name or not classname.endswith(".spec.ts"):
            continue
        nodeid = f"web/tests/e2e/{classname}::{name}"
        if testcase.find("skipped") is not None:
            errors.append(f"Web JUnit testcase 被跳过：{nodeid}")
        executed.setdefault(nodeid, []).append(_testcase_passed(testcase))
    if not executed:
        errors.append(f"Web JUnit 报告 {_display_path(path)} 中没有可对账的 E2E testcase")
    return executed


def _check_covered_tests(
    ac_id: str,
    tests: list[str],
    executed: dict[str, list[bool]],
    junit_path: Path,
    ci_text: str,
    nightly_text: str,
    web_executed: dict[str, list[bool]] | None,
    errors: list[str],
) -> None:
    if not tests:
        errors.append(f"{ac_id}: test_status=covered 时 tests 不能为空")
        return
    for test in tests:
        if PYTEST_NODEID_PATTERN.fullmatch(test):
            results = executed.get(test)
            if not results:
                errors.append(
                    f"{ac_id}: JUnit 中找不到实际执行的测试节点 {test}"
                    f"（报告 {_display_path(junit_path)}）"
                )
                continue
            if not all(results):
                errors.append(f"{ac_id}: 测试节点 {test} 未通过或被执行跳过，不能标 covered")
            continue

        if WEB_TEST_PATTERN.fullmatch(test) is None:
            errors.append(
                f"{ac_id}: covered 测试必须是 pytest nodeid 或 Web Vitest/E2E 测试文件，"
                f"实际 {test!r}"
            )
            continue
        file_part = test.split("::", 1)[0]
        if not (ROOT / file_part).is_file():
            errors.append(f"{ac_id}: Web 测试文件不存在 {file_part}")
            continue
        if "/__tests__/" in file_part:
            if "pnpm test" not in ci_text:
                errors.append(f"{ac_id}: {file_part} 未由 CI 的 pnpm test 执行")
        elif web_executed is not None:
            results = web_executed.get(test)
            if not results:
                errors.append(f"{ac_id}: Web JUnit 中找不到实际执行的测试节点 {test}")
            elif not all(results):
                errors.append(f"{ac_id}: Web 测试节点 {test} 未通过，不能标 covered")
        elif "pnpm test:e2e" not in nightly_text:
            errors.append(f"{ac_id}: {file_part} 未由 nightly 的 pnpm test:e2e 执行")


def _check_gate_tests(ac_id: str, tests: list[str], ci_text: str, errors: list[str]) -> None:
    if not tests:
        errors.append(f"{ac_id}: test_status=gate 时 tests 至少包含一个门禁脚本")
        return
    for test in tests:
        if "::" in test:
            errors.append(f"{ac_id}: gate 条目必须是脚本路径，不能是 pytest nodeid：{test}")
            continue
        if not test.startswith("scripts/") or not test.endswith(".py"):
            errors.append(f"{ac_id}: gate 脚本必须位于 scripts/ 且以 .py 结尾：{test}")
            continue
        if not (ROOT / test).is_file():
            errors.append(f"{ac_id}: 门禁脚本不存在 {test}")
            continue
        if test not in ci_text:
            errors.append(f"{ac_id}: 门禁脚本 {test} 未在 .github/workflows/ci.yml 中执行")


def _check_planned_tests(ac_id: str, tests: list[str], errors: list[str]) -> None:
    for test in tests:
        file_part = test.split("::", 1)[0]
        if not (ROOT / file_part).is_file():
            errors.append(f"{ac_id}: 计划测试引用的文件不存在 {file_part}")


def _check_feature(
    feature: dict[str, Any],
    owner: str,
    workflows: dict[str, dict[str, Any]],
    acs: dict[str, dict[str, Any]],
    errors: list[str],
) -> None:
    _text(feature, "title", owner, errors)
    _text(feature, "milestone", owner, errors)
    wf_refs = _string_list(feature, "workflows", owner, errors)
    ac_refs = _string_list(feature, "acceptance", owner, errors)
    _check_refs(owner, "workflows", wf_refs, workflows, errors)
    _check_refs(owner, "acceptance", ac_refs, acs, errors)
    for wf_id in wf_refs:
        workflow = workflows.get(wf_id)
        if workflow is not None and workflow.get("feature") != owner:
            errors.append(f"{owner}: 工作流 {wf_id} 的 feature 字段未指向本功能")


def _check_workflow(
    workflow: dict[str, Any],
    owner: str,
    features: dict[str, dict[str, Any]],
    sms: dict[str, dict[str, Any]],
    components: dict[str, dict[str, Any]],
    apis: dict[str, dict[str, Any]],
    acs: dict[str, dict[str, Any]],
    errors: list[str],
) -> None:
    _text(workflow, "title", owner, errors)
    feature_id = _text(workflow, "feature", owner, errors)
    if feature_id and feature_id not in features:
        errors.append(f"{owner}: feature 引用了不存在的 {feature_id}")
    elif feature_id and owner not in features[feature_id].get("workflows", []):
        errors.append(f"{owner}: 未在功能 {feature_id} 的 workflows 中登记")

    sm_refs = _string_list(workflow, "state_machines", owner, errors, allow_empty=True)
    reason = workflow.get("no_state_machine_reason")
    if sm_refs:
        if reason is not None:
            errors.append(f"{owner}: 已绑定状态机时不得再声明 no_state_machine_reason")
    elif not isinstance(reason, dict):
        errors.append(
            f"{owner}: state_machines 为空时必须提供 no_state_machine_reason {{code, note}}"
        )
    else:
        reason_entry = cast(dict[str, Any], reason)
        reason_owner = f"{owner}.no_state_machine_reason"
        reason_code = _text(reason_entry, "code", reason_owner, errors)
        _text(reason_entry, "note", reason_owner, errors)
        if reason_code and reason_code not in NO_STATE_MACHINE_REASONS:
            errors.append(f"{reason_owner}: 未声明的理由码 {reason_code!r}")

    cmp_refs = _string_list(workflow, "components", owner, errors)
    api_refs = _string_list(workflow, "apis", owner, errors)
    ac_refs = _string_list(workflow, "acceptance", owner, errors)
    _check_refs(owner, "state_machines", sm_refs, sms, errors)
    _check_refs(owner, "components", cmp_refs, components, errors)
    _check_refs(owner, "apis", api_refs, apis, errors)
    _check_refs(owner, "acceptance", ac_refs, acs, errors)

    for sm_id in sm_refs:
        sm = sms.get(sm_id)
        if sm is not None and owner not in sm.get("workflows", []):
            errors.append(f"{owner}: 状态机 {sm_id} 未反向登记本工作流")
    for cmp_id in cmp_refs:
        component = components.get(cmp_id)
        if component is not None and owner not in component.get("workflows", []):
            errors.append(f"{owner}: 组件 {cmp_id} 未反向登记本工作流")


def _check_state_machine(
    sm: dict[str, Any],
    owner: str,
    workflows: dict[str, dict[str, Any]],
    errors: list[str],
) -> None:
    _text(sm, "title", owner, errors)
    wf_refs = _string_list(sm, "workflows", owner, errors)
    _check_refs(owner, "workflows", wf_refs, workflows, errors)
    for wf_id in wf_refs:
        workflow = workflows.get(wf_id)
        if workflow is not None and owner not in workflow.get("state_machines", []):
            errors.append(f"{owner}: 工作流 {wf_id} 未反向登记本状态机")

    states = _string_list(sm, "states", owner, errors)
    transitions = sm.get("transitions")
    if not isinstance(transitions, list) or not transitions:
        errors.append(f"{owner}: transitions 必须是非空数组")
        return
    if len(set(states)) != len(states):
        errors.append(f"{owner}: states 存在重复项")
    for index, transition in enumerate(transitions):
        if not isinstance(transition, dict):
            errors.append(f"{owner}: transitions[{index}] 必须是对象")
            continue
        entry = cast(dict[str, Any], transition)
        for field in ("from", "to", "action", "permission"):
            _text(entry, field, f"{owner}.transitions[{index}]", errors)
        source = entry.get("from")
        target = entry.get("to")
        permission = entry.get("permission")
        if isinstance(source, str) and source not in states:
            errors.append(f"{owner}: 迁移起点 {source} 不在 states 中")
        if isinstance(target, str) and target not in states:
            errors.append(f"{owner}: 迁移终点 {target} 不在 states 中")
        if isinstance(permission, str) and permission not in TRANSITION_PERMISSIONS:
            errors.append(f"{owner}: 迁移权限 {permission!r} 未在权限矩阵中声明")


def _check_component(
    component: dict[str, Any],
    owner: str,
    workflows: dict[str, dict[str, Any]],
    apis: dict[str, dict[str, Any]],
    errors: list[str],
) -> None:
    _text(component, "title", owner, errors)
    module = _text(component, "module", owner, errors)
    if module and not (ROOT / module).is_dir():
        errors.append(f"{owner}: module 路径不存在 {module}")
    wf_refs = _string_list(component, "workflows", owner, errors)
    api_refs = _string_list(component, "apis", owner, errors)
    _check_refs(owner, "workflows", wf_refs, workflows, errors)
    _check_refs(owner, "apis", api_refs, apis, errors)
    for wf_id in wf_refs:
        workflow = workflows.get(wf_id)
        if workflow is not None and owner not in workflow.get("components", []):
            errors.append(f"{owner}: 工作流 {wf_id} 未反向登记本组件")
    for api_id in api_refs:
        api = apis.get(api_id)
        if api is not None and owner not in api.get("components", []):
            errors.append(f"{owner}: API {api_id} 未反向登记本组件")


def _check_api(
    api: dict[str, Any],
    owner: str,
    contract_ops: dict[str, Operation],
    components: dict[str, dict[str, Any]],
    acs: dict[str, dict[str, Any]],
    errors: list[str],
) -> None:
    operation_id = _text(api, "operation_id", owner, errors)
    method = _text(api, "method", owner, errors)
    path = _text(api, "path", owner, errors)
    permission = _text(api, "permission", owner, errors)
    cmp_refs = _string_list(api, "components", owner, errors)
    ac_refs = _string_list(api, "acceptance", owner, errors)
    _check_refs(owner, "components", cmp_refs, components, errors)
    _check_refs(owner, "acceptance", ac_refs, acs, errors)
    for cmp_id in cmp_refs:
        component = components.get(cmp_id)
        if component is not None and owner not in component.get("apis", []):
            errors.append(f"{owner}: 组件 {cmp_id} 未反向登记本 API")

    contract_op = contract_ops.get(owner)
    if contract_op is None:
        errors.append(f"{owner}: 契约中不存在该 x-trace-id")
        return
    if operation_id != contract_op.operation_id:
        errors.append(
            f"{owner}: operationId 与契约不一致"
            f"（追踪 {operation_id!r} / 契约 {contract_op.operation_id!r}）"
        )
    if method != contract_op.method.upper():
        errors.append(f"{owner}: method 与契约不一致（{method} / {contract_op.method.upper()}）")
    if path != contract_op.path:
        errors.append(f"{owner}: path 与契约不一致（{path} / {contract_op.path}）")
    if permission != contract_op.permission:
        errors.append(
            f"{owner}: permission 与契约不一致（{permission!r} / {contract_op.permission!r}）"
        )


def _check_acceptance(
    ac: dict[str, Any],
    owner: str,
    features: dict[str, dict[str, Any]],
    executed: dict[str, list[bool]],
    ci_text: str,
    nightly_text: str,
    web_executed: dict[str, list[bool]] | None,
    junit_path: Path,
    errors: list[str],
) -> None:
    _text(ac, "title", owner, errors)
    feature_id = _text(ac, "feature", owner, errors)
    if feature_id and feature_id not in features:
        errors.append(f"{owner}: feature 引用了不存在的 {feature_id}")
    priority = _text(ac, "priority", owner, errors)
    if priority and priority not in PRIORITIES:
        errors.append(f"{owner}: priority 必须是 P0/P1/P2，实际 {priority!r}")
    _text(ac, "verification", owner, errors)
    test_status = _text(ac, "test_status", owner, errors)
    if test_status and test_status not in TEST_STATUSES:
        errors.append(f"{owner}: test_status 必须是 covered/gate/planned，实际 {test_status!r}")
    tests = _string_list(ac, "tests", owner, errors, allow_empty=True)
    if test_status == "covered":
        _check_covered_tests(
            owner,
            tests,
            executed,
            junit_path,
            ci_text,
            nightly_text,
            web_executed,
            errors,
        )
    elif test_status == "gate":
        _check_gate_tests(owner, tests, ci_text, errors)
    elif test_status == "pending_milestone":
        milestone = _text(ac, "pending_milestone", owner, errors)
        if milestone and milestone not in PENDING_MILESTONES:
            errors.append(f"{owner}: pending_milestone 必须是 M3、M4 或 M5，实际 {milestone!r}")
        _check_planned_tests(owner, tests, errors)
    elif test_status == "planned":
        _check_planned_tests(owner, tests, errors)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="校验追踪链与 JUnit 测试执行记录")
    parser.add_argument(
        "--junit",
        type=Path,
        default=JUNIT_PATH,
        help="pytest JUnit XML 路径（默认 reports/junit.xml）",
    )
    parser.add_argument(
        "--web-junit",
        type=Path,
        default=None,
        help="Playwright E2E JUnit XML 路径；提供后 Web E2E 证据按实际 testcase 对账",
    )
    args = parser.parse_args(argv)
    junit_path = Path(args.junit)

    errors: list[str] = []
    document = _load_document(errors)
    spec, _ = load_contract()
    contract_ops = {op.trace_id: op for op in iter_operations(spec)}
    junit = _load_junit(junit_path, errors)
    executed = junit.executed
    web_executed = (
        load_web_junit(Path(args.web_junit), errors) if args.web_junit is not None else None
    )
    if junit.skipped:
        errors.append("JUnit 中存在被跳过的测试，CI 不允许跳过用例：" + "、".join(junit.skipped))
    ci_text = CI_WORKFLOW_PATH.read_text(encoding="utf-8") if CI_WORKFLOW_PATH.is_file() else ""
    nightly_text = (
        NIGHTLY_WORKFLOW_PATH.read_text(encoding="utf-8") if NIGHTLY_WORKFLOW_PATH.is_file() else ""
    )
    if not ci_text:
        errors.append(f"缺少 CI 工作流 {CI_WORKFLOW_PATH.relative_to(ROOT)}，无法校验 gate 脚本")
    if not nightly_text:
        errors.append(
            f"缺少 nightly 工作流 {NIGHTLY_WORKFLOW_PATH.relative_to(ROOT)}，无法校验 E2E 测试"
        )

    sections = {
        name: _index(_section(document, name, errors), prefix, name, errors)
        for name, prefix in SECTIONS.items()
    }
    features = sections["features"]
    workflows = sections["workflows"]
    state_machines = sections["state_machines"]
    components = sections["components"]
    apis = sections["apis"]
    acs = sections["acceptance_criteria"]

    all_ids: dict[str, str] = {}
    for name, index in sections.items():
        for item_id in index:
            if item_id in all_ids:
                errors.append(f"{name}: id {item_id} 与 {all_ids[item_id]} 重复")
            all_ids[item_id] = name

    for owner, feature in features.items():
        _check_feature(feature, owner, workflows, acs, errors)
    for owner, workflow in workflows.items():
        _check_workflow(workflow, owner, features, state_machines, components, apis, acs, errors)
    for owner, sm in state_machines.items():
        _check_state_machine(sm, owner, workflows, errors)
    for owner, component in components.items():
        _check_component(component, owner, workflows, apis, errors)
    for owner, api in apis.items():
        _check_api(api, owner, contract_ops, components, acs, errors)
    for owner, ac in acs.items():
        _check_acceptance(
            ac,
            owner,
            features,
            executed,
            ci_text,
            nightly_text,
            web_executed,
            junit_path,
            errors,
        )

    # 引用覆盖：所有条目都必须被上层引用，避免孤儿记录。
    referenced_workflows = {
        ref for feature in features.values() for ref in feature.get("workflows", [])
    }
    referenced_sms = {
        ref for workflow in workflows.values() for ref in workflow.get("state_machines", [])
    }
    referenced_components = {
        ref for workflow in workflows.values() for ref in workflow.get("components", [])
    }
    referenced_apis = {ref for workflow in workflows.values() for ref in workflow.get("apis", [])}
    referenced_acs = {ref for feature in features.values() for ref in feature.get("acceptance", [])}
    for section, referenced in (
        ("workflows", referenced_workflows),
        ("state_machines", referenced_sms),
        ("components", referenced_components),
        ("apis", referenced_apis),
        ("acceptance_criteria", referenced_acs),
    ):
        for item_id in sections[section]:
            if item_id not in referenced:
                errors.append(f"{section}: {item_id} 未被上层条目引用（孤儿链）")

    # 契约与追踪记录必须一一对应。
    tracked_api_ids = set(apis)
    contract_ids = set(contract_ops)
    for missing in sorted(contract_ids - tracked_api_ids):
        errors.append(f"契约操作 {missing} 缺少追踪记录")
    for extra in sorted(tracked_api_ids - contract_ids):
        errors.append(f"追踪记录 {extra} 在契约中不存在")

    # 所有受保护端点必须由 RBAC 工作流覆盖。
    rbac_workflow = workflows.get("WF-002")
    if rbac_workflow is None:
        errors.append("缺少 RBAC 横切工作流 WF-002")
    else:
        rbac_apis = set(rbac_workflow.get("apis", []))
        for api_id, api in apis.items():
            permission = api.get("permission")
            if permission not in {"public", "authenticated"} and api_id not in rbac_apis:
                errors.append(f"{api_id}: 受保护端点未被 WF-002 覆盖")

    if errors:
        print(f"追踪链检查失败，共 {len(errors)} 项：", file=sys.stderr)
        for position, message in enumerate(errors, start=1):
            print(f"  {position}. {message}", file=sys.stderr)
        return 1

    print(
        "追踪链检查通过："
        f"F={len(features)}，WF={len(workflows)}，SM={len(state_machines)}，"
        f"CMP={len(components)}，API={len(apis)}，AC={len(acs)}，"
        f"JUnit testcase={junit.testcase_count}。"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

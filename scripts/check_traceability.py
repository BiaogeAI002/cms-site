#!/usr/bin/env python3
"""追踪链门禁。

校验 `docs/traceability.json` 与契约：
- 编号唯一且格式正确（F/WF/SM/CMP/API/AC）；
- 引用双向一致，无断链、无孤儿条目；
- 每个 API 与 `contracts/openapi.yaml` 的 operationId、方法、路径、权限完全一致；
- 契约中的每个操作都有追踪记录，追踪记录中的每个 API 都在契约中；
- 受保护的端点均被 RBAC 工作流覆盖；
- 已覆盖（covered）的验收标准必须绑定真实存在的测试文件。
"""

from __future__ import annotations

import json
import re
import sys
from typing import Any, cast

from contract_lib import PERMISSIONS, ROOT, Operation, iter_operations, load_contract

TRACEABILITY_PATH = ROOT / "docs" / "traceability.json"
SECTIONS: dict[str, str] = {
    "features": "F",
    "workflows": "WF",
    "state_machines": "SM",
    "components": "CMP",
    "apis": "API",
    "acceptance_criteria": "AC",
}
TRANSITION_PERMISSIONS = PERMISSIONS | {"system"}
TEST_STATUSES = {"covered", "planned"}
PRIORITIES = {"P0", "P1", "P2"}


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
    pattern = re.compile(rf"^{prefix}-\d{{3}}$")
    result: dict[str, dict[str, Any]] = {}
    for item in items:
        item_id = item.get("id")
        if not isinstance(item_id, str) or not pattern.fullmatch(item_id):
            errors.append(f"{section}: 非法 id {item_id!r}，应形如 {prefix}-001")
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


def _check_tests(ac_id: str, test_status: str, tests: list[str], errors: list[str]) -> None:
    if test_status == "covered" and not tests:
        errors.append(f"{ac_id}: test_status=covered 时 tests 不能为空")
    for test in tests:
        file_part = test.split("::", 1)[0]
        if not (ROOT / file_part).is_file():
            errors.append(f"{ac_id}: 绑定的测试文件不存在 {file_part}")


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
        errors.append(f"{owner}: test_status 必须是 covered/planned，实际 {test_status!r}")
    tests = _string_list(ac, "tests", owner, errors, allow_empty=True)
    if test_status in TEST_STATUSES:
        _check_tests(owner, test_status, tests, errors)


def main() -> int:
    errors: list[str] = []
    document = _load_document(errors)
    spec, _ = load_contract()
    contract_ops = {op.trace_id: op for op in iter_operations(spec)}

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
        _check_acceptance(ac, owner, features, errors)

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
        f"CMP={len(components)}，API={len(apis)}，AC={len(acs)}。"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

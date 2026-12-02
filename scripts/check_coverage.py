#!/usr/bin/env python3
"""覆盖率硬门禁。

读取 pytest-cov 生成的 `coverage.json`，要求：
- 行覆盖率（covered_lines / num_statements）≥ 80%；
- 分支覆盖率（covered_branches / num_branches）≥ 80%。

覆盖率不达标时以非零码退出，使 CI 变红；没有分支数据时分支项按 100% 处理。
`pyproject.toml` 同时设置 `fail_under = 80` 作为合并覆盖率的兜底。
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from typing import Any, cast

from contract_lib import ROOT

LINE_MINIMUM = 80.0
BRANCH_MINIMUM = 80.0
DEFAULT_REPORT = ROOT / "coverage.json"


def _load_totals(path: Path) -> tuple[dict[str, Any] | None, list[str]]:
    errors: list[str] = []
    if not path.is_file():
        return None, [f"缺少覆盖率报告 {path}；先运行 pytest --cov-report=json:{path.name}"]
    try:
        loaded = json.loads(path.read_text(encoding="utf-8"))
    except json.JSONDecodeError as exc:
        return None, [f"覆盖率报告不是合法 JSON: {exc}"]
    if not isinstance(loaded, dict):
        return None, ["覆盖率报告顶层必须是对象"]
    totals = loaded.get("totals")
    if not isinstance(totals, dict):
        return None, ["覆盖率报告缺少 totals 字段"]
    return cast(dict[str, Any], totals), errors


def _int_field(totals: dict[str, Any], field: str, errors: list[str]) -> int:
    value = totals.get(field, 0)
    if not isinstance(value, int) or value < 0:
        errors.append(f"覆盖率 totals.{field} 非法: {value!r}")
        return 0
    return value


def _percentage(covered: int, total: int) -> float:
    if total == 0:
        return 100.0
    return covered / total * 100.0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="检查行覆盖率与分支覆盖率阈值")
    parser.add_argument("--report", type=Path, default=DEFAULT_REPORT, help="coverage.json 路径")
    args = parser.parse_args(argv)
    report_path = Path(args.report)

    totals, errors = _load_totals(report_path)
    if totals is None:
        for message in errors:
            print(message, file=sys.stderr)
        return 1

    num_statements = _int_field(totals, "num_statements", errors)
    covered_lines = _int_field(totals, "covered_lines", errors)
    num_branches = _int_field(totals, "num_branches", errors)
    covered_branches = _int_field(totals, "covered_branches", errors)

    if errors:
        for message in errors:
            print(message, file=sys.stderr)
        return 1

    line_percentage = _percentage(covered_lines, num_statements)
    branch_percentage = _percentage(covered_branches, num_branches)
    print(
        f"行覆盖率 {line_percentage:.2f}%（{covered_lines}/{num_statements}），"
        f"分支覆盖率 {branch_percentage:.2f}%（{covered_branches}/{num_branches}）"
    )

    failures: list[str] = []
    if line_percentage < LINE_MINIMUM:
        failures.append(f"行覆盖率 {line_percentage:.2f}% 低于阈值 {LINE_MINIMUM:.0f}%")
    if branch_percentage < BRANCH_MINIMUM:
        failures.append(f"分支覆盖率 {branch_percentage:.2f}% 低于阈值 {BRANCH_MINIMUM:.0f}%")
    if failures:
        for message in failures:
            print(f"覆盖率门禁失败：{message}", file=sys.stderr)
        return 1

    print(f"覆盖率门禁通过：行/分支均不低于 {LINE_MINIMUM:.0f}%。")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

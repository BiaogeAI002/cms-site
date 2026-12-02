"""Web E2E JUnit 对账测试。"""

from __future__ import annotations

import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts"))

from check_traceability import load_web_junit  # noqa: E402


def test_playwright_junit_maps_to_web_e2e_nodeid(tmp_path: Path) -> None:
    report = tmp_path / "e2e-junit.xml"
    report.write_text(
        """<testsuites>
<testsuite name="lifecycle.spec.ts" tests="1" failures="0" skipped="0">
<testcase name="内容创建、审核、发布、公开读取、下线与回滚全生命周期"
          classname="lifecycle.spec.ts" />
</testsuite>
</testsuites>""",
        encoding="utf-8",
    )
    errors: list[str] = []

    result = load_web_junit(report, errors)

    assert errors == []
    assert result[
        "web/tests/e2e/lifecycle.spec.ts::内容创建、审核、发布、公开读取、下线与回滚全生命周期"
    ] == [True]

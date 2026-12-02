"""M5 CI 门禁结构约束。"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import yaml

ROOT = Path(__file__).resolve().parents[2]


def _workflow(path: str) -> dict[Any, Any]:
    loaded = yaml.safe_load((ROOT / path).read_text(encoding="utf-8"))
    assert isinstance(loaded, dict)
    return loaded


def test_nightly_workflow_runs_full_stack_and_core_e2e() -> None:
    workflow = _workflow(".github/workflows/nightly.yml")
    triggers = workflow[True]
    assert "schedule" in triggers
    assert "workflow_dispatch" in triggers
    jobs = workflow["jobs"]
    assert {"ci", "e2e", "nightly-gate"} <= set(jobs)
    assert jobs["e2e"]["services"]["mysql"]["image"] == "mysql:8.4"
    e2e_text = json.dumps(jobs["e2e"])
    assert "pnpm test:e2e" in e2e_text
    assert "pip install --require-hashes -r requirements.lock" in e2e_text
    assert "pip install --no-build-isolation -e . --no-deps" in e2e_text
    assert 'pip install -e ".[dev]"' not in e2e_text
    assert "check_traceability.py --web-junit web/test-results/e2e-junit.xml" in e2e_text
    assert "nightly-gate" in jobs


def test_ci_sast_is_required_and_bandit_scans_application() -> None:
    workflow = _workflow(".github/workflows/ci.yml")
    jobs = workflow["jobs"]
    assert "sast" in jobs
    assert "sast" in jobs["ci-gate"]["needs"]
    sast_text = json.dumps(jobs["sast"])
    assert "bandit==1.8.6" in sast_text
    assert "backend/app" in sast_text


def test_ci_uploads_m5_evidence() -> None:
    workflow = _workflow(".github/workflows/ci.yml")
    workflow_text = json.dumps(workflow)
    for artifact in (
        "backend-evidence",
        "web-evidence",
        "mysql-migration-evidence",
        "sast-evidence",
    ):
        assert artifact in workflow_text
    assert "reports/junit.xml" in workflow_text
    assert "web/test-results/visual-junit.xml" in workflow_text
    assert "coverage.json" in workflow_text
    assert "reports/bandit.json" in workflow_text


def test_web_visual_and_entry_client_gates_are_built_site_aware() -> None:
    web_package = json.loads((ROOT / "web/package.json").read_text(encoding="utf-8"))
    scripts = web_package["scripts"]
    assert scripts["test:visual"].startswith(
        "pnpm --filter @cms/site build:release:fixture && playwright test"
    )
    assert scripts["test:e2e"] == (
        "playwright test --config playwright.e2e.config.ts --project=chromium"
    )

    playwright = (ROOT / "web/playwright.config.ts").read_text(encoding="utf-8")
    assert "node site/scripts/serve-dist.mjs --port 4174 --host 127.0.0.1" in playwright
    assert "http://127.0.0.1:4174/" in playwright
    assert "test-results/visual-junit.xml" in playwright

    vitest = (ROOT / "web/vitest.config.ts").read_text(encoding="utf-8")
    assert "'site/src/entry-client.ts'" not in vitest


def test_m5_acceptance_alignment_is_explicit_and_traceable() -> None:
    traceability = json.loads((ROOT / "docs/traceability.json").read_text(encoding="utf-8"))
    acs = {ac["id"]: ac for ac in traceability["acceptance_criteria"]}
    expected_status = {
        "AC-005": "covered",
        "AC-015": "covered",
        "AC-018": "covered",
        "AC-019": "covered",
        "AC-020": "pending_milestone",
        "AC-021": "covered",
        "AC-028": "covered",
        "AC-029": "pending_milestone",
        "AC-030": "pending_milestone",
        "AC-033": "covered",
    }
    for ac_id, status in expected_status.items():
        assert acs[ac_id]["test_status"] == status
        if status == "pending_milestone":
            assert acs[ac_id]["pending_milestone"] == "M5"
        assert acs[ac_id]["tests"]

    security = (ROOT / "docs/security-ac.md").read_text(encoding="utf-8")
    assert "SAST 尚未接入" not in security
    assert "web/tests/e2e/lifecycle.spec.ts" in security

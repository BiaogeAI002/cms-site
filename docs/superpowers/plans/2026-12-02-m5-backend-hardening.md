# M5 Backend Hardening Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Close M5 backend security and publishing hardening items with MySQL-backed shared runtime state, complete audit context, and artifact/reconciliation fixes.

**Architecture:** Add one migration and two shared-runtime tables, route public/preview limits and cache through a focused service, propagate request audit context through middleware, then add the remaining content/publishing regressions.

**Tech Stack:** FastAPI, SQLAlchemy, Alembic, MySQL 8.4, SQLite tests, pytest.

## Global Constraints

- Do not merge the PR.
- Do not introduce Redis or another runtime service.
- Keep public API paths and external error contracts unchanged.
- Audit retention is configurable with a 180-day minimum.
- Every behavior change starts with a failing test.

---

### Task 1: Shared runtime persistence and migration

**Files:**
- Create: `backend/app/shared_runtime.py`
- Create: `backend/alembic/versions/0006_m5_hardening.py`
- Modify: `backend/app/models.py`
- Test: `backend/tests/test_shared_runtime.py`

**Interfaces:**
- Produces: `consume_rate_limit(db, site_id, scope, subject, limit, window_seconds)`
- Produces: `read_public_cache(db, cache_key)`
- Produces: `write_public_cache(db, cache_key, payload, ttl_seconds)`
- Produces: `clear_shared_runtime(db)`

- [ ] Write tests proving two sessions share a limit, limits expire, cache round-trips, and expired cache is ignored.
- [ ] Run `pytest -q backend/tests/test_shared_runtime.py` and verify missing symbols fail.
- [ ] Add `SharedRateLimit` and `SharedPublicCache` models plus migration.
- [ ] Implement dialect-aware atomic upserts and cleanup.
- [ ] Re-run the test file and migration round-trip.
- [ ] Commit `feat(backend): add shared runtime state`.

### Task 2: Public/preview shared limits and cache

**Files:**
- Modify: `backend/app/api/public.py`
- Modify: `backend/tests/test_public.py`
- Test: `backend/tests/test_mysql_concurrency.py`

**Interfaces:**
- Consumes: Task 1 shared-runtime functions.
- Produces: public endpoints keep existing response models while internal cache payloads are JSON-compatible.

- [ ] Replace in-memory fixtures with DB cleanup tests.
- [ ] Add a two-session API test proving the second worker sees the first limit.
- [ ] Add MySQL concurrent counter/cache tests.
- [ ] Implement DB-backed `_consume_public_limit`, `_consume_preview_limit`, and `_cached`.
- [ ] Keep active release ID in the cache key and assert immediate unpublish invalidation.
- [ ] Run public and MySQL tests.
- [ ] Commit `feat(backend): share public limits and cache`.

### Task 3: Audit context, events, and retention

**Files:**
- Create: `backend/app/audit.py`
- Create: `scripts/purge_audit_logs.py`
- Modify: `backend/app/models.py`
- Modify: `backend/app/main.py`
- Modify: `backend/app/errors.py`
- Modify: `backend/app/security/service.py`
- Modify: `backend/app/security/dependencies.py`
- Modify: `backend/app/cms/content/service.py`
- Modify: `backend/app/cms/content/workflow.py`
- Modify: `backend/app/cms/media/service.py`
- Modify: `backend/app/cms/publishing/service.py`
- Modify: `backend/app/api/public.py`
- Test: `backend/tests/test_audit.py`
- Test: `backend/tests/test_public.py`

**Interfaces:**
- Produces: `audit_request_context(client_ip, user_agent)` context manager.
- Produces: `current_audit_fields() -> dict[str, str | None]`.
- Produces: `purge_audit_logs(db, retention_days, now=None, batch_size=1000) -> int`.

- [ ] Write failing tests for IP/UA persistence, permission-denial audit, public-read audit, preview issue/activation audit, and 180-day cleanup.
- [ ] Add normalized IP/UA context middleware and audit columns.
- [ ] Write all audit rows through shared context fields.
- [ ] Implement the cleanup library and CLI; consume the repository lock/SBOM gate supplied by main.
- [ ] Run auth, review, publishing, public, and audit tests.
- [ ] Commit `feat(backend): complete audit context and retention`.

### Task 4: Content and publishing LOW fixes

**Files:**
- Modify: `backend/app/cms/content/service.py`
- Modify: `backend/app/cms/publishing/worker.py`
- Modify: `backend/app/cms/publishing/renderer.py`
- Modify: `backend/tests/test_public.py`
- Modify: `backend/tests/test_publishing.py`

**Interfaces:**
- Produces: home deletion updates `Site.revision` and `site.home_page_cleared` audit.
- Produces: reconciliation repairs slot after an unrecoverable unknown release.
- Produces: minimized `content.json` and `manifest.json`.
- Produces: route-level `page-data.json` artifacts registered as `page-data`.

- [ ] Write failing tests for site revision/audit, unrecoverable reconciliation slot repair, minimized artifacts, and page-data registration.
- [ ] Implement the minimal production changes.
- [ ] Run content, publishing, and public tests.
- [ ] Commit `fix(backend): close M5 content and publishing lows`.

### Task 5: Documentation and full gates

**Files:**
- Modify: `docs/data-model.md`
- Modify: `docs/spec.md`
- Modify: `docs/deployment.md`
- Modify: `docs/traceability.json`

- [ ] Document shared tables, audit fields/retention command, artifact types, and remaining operational limits.
- [ ] Add traceability mappings for the new tests.
- [ ] Run `make check`.
- [ ] Run MySQL upgrade/downgrade/upgrade/check and the MySQL concurrency marker.
- [ ] Run Web lint/typecheck/tests/build/API drift and pip-audit.
- [ ] Commit `docs: record M5 backend hardening`.
- [ ] Push the branch, create the PR, and wait for all CI checks.

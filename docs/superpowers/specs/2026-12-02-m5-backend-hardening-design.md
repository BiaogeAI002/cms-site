# M5 Backend Hardening Design

## Goal

Finish the M5 backend hardening items without introducing a new runtime dependency:
shared public/preview limits and cache use the existing MySQL database, audit rows
carry request context and have a configurable 180-day minimum retention policy, and
the remaining publishing/content LOW items are closed with regression tests.

## Shared Runtime State

`shared_rate_limits` stores fixed-window counters keyed by site, scope, hashed
subject, and window start. Inserts use the active SQLAlchemy dialect's atomic
upsert so API workers sharing MySQL observe one counter.

`shared_public_cache` stores JSON payloads keyed by site, active release ID, and
endpoint key. A cache row is valid only while its database expiry is in the
future. The active release ID remains part of the key, so publication and
unpublish invalidation do not depend on a process-local clear.

The application still emits `Cache-Control: no-store`; the database cache is only
an internal short-duration work reduction layer.

## Audit

Request middleware places normalized client IP and User-Agent in a context
variable. Existing audit writers read that context, so login, content, media,
review, publishing, and permission-denial events share the same fields without
threading a request object through every domain service.

Public reads and preview creation/activation write explicit audit rows. Audit
columns are `client_ip`, `user_agent`, request ID, UTC time, actor/site/resource,
state transition, and redacted diff. No token, password, body, or session value
is copied into audit data.

The retention command is intended for a separate cleanup account. It deletes
batches older than `CMS_AUDIT_RETENTION_DAYS`, whose configured floor is 180 days.

## Remaining LOW Items

- Deleting the selected home page advances `Site.revision` and records a site
  audit event in the same transaction.
- Recording activation failures keeps the slot unchanged while activation is
  unknown; reconciliation must restore the previous active release when an
  unknown batch cannot be completed.
- `content.json` omits DB-internal resource/revision IDs and cover media IDs while
  preserving fields needed by the public snapshot parser.
- `manifest.json` contains only release ID and resource type/path inventory.
- Every rendered content route also emits and registers `page-data.json` as a
  `ReleaseArtifact`.

## Deployment Snapshot Producer And Ownership

The release snapshot producer is a manually dispatched GitHub workflow running on
a private `cms-release` runner that can reach the production database and
`CMS_RELEASE_ROOT`. It executes the same read-only exporter, validates
`release_id`, writes exactly one `release-snapshot.json`, records its SHA-256,
and uploads the `cms-site-release-snapshot` artifact consumed by deploy.

Deployment output uses an independent immutable namespace
`site-dist-<release_id>-r<run_attempt>`. A sidecar manifest binds release ID,
snapshot SHA-256, commit, site base URL, and the dist checksum manifest hash.
The deployment workflow never writes `release_artifacts`: those rows remain the
authoritative append-only record of Worker output in the server release
directory. GitHub site-dist is a derived deployment copy, not a replacement
for release history.

## Tests

- SQLite integration tests cover shared limit/cache behavior, audit context,
  retention, public/preview audit, home revision/audit, reconciliation repair,
  and minimized artifacts.
- The real-MySQL suite verifies concurrent shared rate-limit increments and
  shared-cache reads across independent sessions.
- Existing coverage, contract, traceability, Web, migration round-trip, and
  security gates remain required.

## Out of Scope

Redis deployment, CDN integration, and product decisions that change public API
semantics are not part of this change.

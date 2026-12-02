# cms-site M5 安全验收记录（最终复评）

- 验收日期：2026-12-02
- 验收基线：`main` @ `10d0e8a`（PR #43 合并后；包含 #35、#36、#38、#41、#42、#43 的 M5 工作）
- CI 证据：[main ci run 46855360369](https://github.com/BiaogeAI002/cms-site/actions/runs/46855360369)（8/8 + `ci-gate`，含 `security / SAST (bandit)`、`security / supply chain (SBOM)`、`mysql migrations`、`web`）；[PR #36 ci run 46851812037](https://github.com/BiaogeAI002/cms-site/actions/runs/46851812037)（8/8 + `ci-gate`）
- CI artifacts（run 46855360369）：`backend-evidence`、`web-evidence`、`mysql-migration-evidence`、`sast-evidence`、`dependency-audit-evidence`、`gitleaks-results.sarif`、`sbom-cyclonedx`
- 部署层证据：本地部署测试（item 89，2026-12-02；`main` @ `10d0e8a`；仅 127.0.0.1，非生产）报告与 94 个证据文件见 `local-deploy-test/evidence/`；详见第 9 节
- 验收依据：`docs/security-ac.md` AC-SEC-01…24；`docs/spec.md`；`docs/ci-gates.md` 2.4
- 验收方式：静态审查 + 既有 pytest 节点 + CI 运行/artifact 证据；本轮只更新验收文档，不改业务代码

## 1. 结论摘要

**M5 安全验收：未通过（NOT PASS）。软件侧安全实现与 CI 门禁已完成；AC-SEC-14 已由本地部署证据关闭，AC-SEC-19 仍缺生产级证据。**

| M5 退出条件 | 结论 | 说明 |
| --- | --- | --- |
| required check 全绿 | ✅ PASS | `main` @ `10d0e8a` 的 ci run 46855360369：8/8 + `ci-gate` 全绿（contract、lint/pytest、web、mysql、pip-audit、SAST、gitleaks、SBOM） |
| P0/P1 安全 AC 无未关闭项 | ❌ FAIL | P0：无；P1：AC-SEC-19（见第 4 节）。AC-SEC-14 已由本地部署证据关闭（生产复验项见第 9 节） |
| 证据可追溯 | ⚠️ PARTIAL | `docs/traceability.json` 仍有 4 条 P1 非安全验收为 `pending_milestone`：`AC-010/020/029/030`（见第 5 节） |

**上线阻断项**：AC-SEC-19（管理端 Nginx 模板入仓、生产 HTTPS/HSTS 与 CDN 下 CSP/Referrer 实测；`/public/v1` 与 `/preview` 的 `no-referrer` 不得被放宽），以及生产环境的真实 IP/可信反代与审计 DB 授权复验。AC-SEC-14 已由本地部署证据关闭（第 9 节）。

### 1.1 最终状态总览

| 状态 | AC | 说明 |
| --- | --- | --- |
| ✅ PASS | AC-SEC-01…17、20…24 | 实现、测试与 CI 证据齐备；AC-SEC-14 另由本地部署证据关闭（第 9 节） |
| ✅ PASS（代码层） | AC-SEC-18 | 180 天保留、分批清理、去敏与只追加测试通过；本地 DB 授权证据已留（第 9.3 节）；生产 DB 授权与 cleanup 账号仍需 DBA 复验 |
| ⚠️ PARTIAL | AC-SEC-19 | 本地部署头验证通过；管理端模板/CSP 媒体域/current/双来源已由 #44/#47 入仓；仅生产 HTTPS/HSTS 与 CDN 覆盖待复验（部署轨道重跑本地证据中） |
| ❌ FAIL | 无 | — |

**M5 期间修复/关闭**：AC-SEC-03（自审 reason）、AC-SEC-10（静态/导出清洗）、AC-SEC-14（本地部署证据）、AC-SEC-16（共享限流含 unpublish）、AC-SEC-17（审计字段与采样）、AC-SEC-18（保留/清理代码层）、AC-SEC-20（no-store 与生产 `/docs` 关闭）、AC-SEC-21（SAST 接入）、AC-SEC-22（锁文件与 SBOM）、AC-SEC-23（解析式默认凭据校验）；复验 M-2（cache key SHA-256 + 列 64）与 M-3（审计采样、分批清理 + 独立 cleanup DB、unpublish 限速）已修复。

## 2. AC-SEC-01…24 逐条验收

状态定义：PASS = 实现与证据齐备；PARTIAL = 实现存在但要求项/证据不全；FAIL = 未实现或无证据。

| AC | 优先级 | 状态 | 主要证据（测试节点 / 代码 / CI） | 未关闭或备注 |
| --- | --- | --- | --- | --- |
| AC-SEC-01 管理端默认拒绝 | P0 | ✅ PASS | `backend/tests/test_auth.py::test_management_endpoints_require_session`、`::test_every_runtime_management_operation_requires_session`；`backend/app/api/router.py` 默认挂载 `require_session/require_csrf`；契约检查 `scripts/check_contract.py` | 无 |
| AC-SEC-02 权限矩阵 | P0 | ✅ PASS | `test_auth.py::test_role_matrix_and_logout_revocation`、`::test_role_permission_sets_match_spec`、`::test_endpoint_permission_matrix_representatives`；`backend/app/security/dependencies.py`；契约权限集合 | 无 |
| AC-SEC-03 所有权/职责分离 | P0 | ✅ PASS | `test_auth.py::test_author_cannot_read_or_update_another_authors_draft`；`test_review_workflow.py::test_review_four_eyes_reject_and_withdraw`、`::test_last_editor_cannot_approve_page_or_article`、`::test_review_action_matrix_audits_transition`；自审 reason 已统一为 `SELF_REVIEW_FORBIDDEN` | 无 |
| AC-SEC-04 会话安全 | P0 | ✅ PASS | `test_auth.py::test_login_sets_secure_attributes_and_me_returns_session`、`::test_login_rotates_prior_cookie_and_rejects_untrusted_origin`；`test_config.py::test_production_rejects_insecure_cookie`、`::test_production_rejects_non_httponly_cookie`、`::test_samesite_none_requires_secure_cookie` | 无 |
| AC-SEC-05 密码与登录 | P0 | ✅ PASS | `test_auth.py::test_invalid_and_unknown_login_are_indistinguishable`、`::test_login_is_rate_limited_after_five_failures`、`::test_login_ip_limit_blocks_email_rotation`；`backend/app/security/passwords.py`（Argon2id m=19MiB/t=2/p=1、dummy hash、rehash） | 无 |
| AC-SEC-06 模型/仓储 site_id | P0 | ✅ PASS | `test_content.py::test_repository_scope_returns_not_found_for_cross_site`；`backend/app/models.py` 复合 `(site_id, id)` 键与含 `site_id` 唯一约束；迁移 0002–0007 | 无自动化“无 site_id 查询”守卫，依赖代码评审 |
| AC-SEC-07 跨站 404 | P0 | ✅ PASS | `test_content.py::test_repository_scope_returns_not_found_for_cross_site`（channel/page/article/media 读写删）；公开/预览按 `settings.site_id` | 公开端跨站用例建议补测 |
| AC-SEC-08 站点上下文 | P0 | ✅ PASS | `settings.site_id` 固定站点；公共/预览/管理查询均带 site 条件；`test_public.py::test_public_reads_only_active_release_and_sets_security_headers` | 无 |
| AC-SEC-09 富文本入库清洗 | P0 | ✅ PASS | `test_content.py::test_article_tags_sanitization_and_update`、`::test_richtext_whitelist_payload_matrix`、`::test_image_src_filter_uses_parsed_attributes`；nh3 + `attribute_filter` | 无 |
| AC-SEC-10 渲染与输出防线 | P0 | ✅ PASS | `test_public.py::test_public_article_sanitizes_tampered_snapshot_html`、`test_publishing.py::test_static_renderer_sanitizes_tampered_article_snapshots`；`backend/app/cms/public/service.py:237`、`publishing/service.py:1272`、`publishing/renderer.py`（HTML/page-data/content 统一 sanitize） | 预览与公开 Web 渲染组件一致性以同一清洗结果和测试覆盖 |
| AC-SEC-11 链接/图片/表格白名单 | P0 | ✅ PASS | `test_content.py::test_richtext_whitelist_payload_matrix`、`::test_image_src_filter_uses_parsed_attributes`；`test_contract.py::test_navigation_url_whitelist_pattern`、`::test_seo_urls_reject_non_http_schemes` | 无 |
| AC-SEC-12 magic number | P0 | ✅ PASS | `test_media.py::test_media_rejects_unsupported_corrupt_and_unsafe_files`、`::test_media_accepts_all_supported_magic_numbers` | 无 |
| AC-SEC-13 大小/文件名/路径 | P0 | ✅ PASS | `test_media.py::test_media_size_limit_uses_configuration`；非法文件名/路径用例在 `::test_media_rejects_unsupported_corrupt_and_unsafe_files` | 无 |
| AC-SEC-14 解码/交付/隔离 | P0 | ✅ PASS | `test_media.py::test_high_resolution_decompression_bomb_is_rejected_before_decode`；本地部署（item 89）：PDF `application/pdf` + `Content-Disposition: attachment` + nosniff、PNG 内联无下载头、媒体独立入口/根、`.svg`/`.html` 404、管理端 `/media/*` 404（`smoke/media-*`、`smoke/header-matrix.txt`） | 生产复验：真实媒体域名/TLS/CDN 是否保留 `Content-Disposition`/`nosniff`，媒体存储与 `current` 路径统一（第 9 节） |
| AC-SEC-15 CSRF | P1 | ✅ PASS | `test_auth.py::test_csrf_is_required_and_mismatch_is_forbidden`；契约检查强制 CSRF 头声明 | 无 |
| AC-SEC-16 限流/边界 | P1 | ✅ PASS | `test_shared_runtime.py::test_rate_limit_counter_is_shared_across_sessions`、`test_mysql_concurrency.py::test_real_mysql_shared_rate_limit_and_cache_are_cross_session`、`test_security_hardening.py::test_upload_publish_and_preview_creation_share_action_limits`；`test_auth.py::test_login_is_rate_limited_after_five_failures`、`test_public.py::test_preview_route_headers_binding_rate_limit_and_no_token_logging` | 共享限流/缓存已落地；unpublish 已接入 action limit |
| AC-SEC-17 审计字段/事件 | P1 | ✅ PASS | `test_audit.py::test_audit_context_covers_denial_public_read_and_preview`、`::test_public_audit_sampling_can_disable_success_and_error_writes`、`test_security_hardening.py::test_management_responses_are_not_cacheable`；`backend/app/audit.py` 统一写 `actor_role/client_ip/user_agent/request_id` | 公开读取审计按 `public_audit_sample_percent` 采样（M-3 已处理），需容量监控 |
| AC-SEC-18 保留/完整性/去敏 | P1 | ✅ PASS（代码层） | `test_audit.py::test_audit_retention_enforces_180_day_floor_and_removes_older_rows`、`test_mysql_concurrency.py::test_real_mysql_audit_app_account_is_append_only`；`scripts/purge_audit_logs.py`（`audit_cleanup_database_url` + 分批）、`scripts/audit_grants.sql` | 生产 DB 只追加授权仍需 DBA 复验（本地已留证，第 9.3 节）；`audit_grants.sql` 表级 REVOKE 不覆盖 DB 级权限（LOW），文档已要求 SHOW GRANTS 核对 |
| AC-SEC-19 CSP/安全头 | P1 | ⚠️ PARTIAL | `test_public.py::test_public_reads_only_active_release_and_sets_security_headers`、`::test_preview_route_headers_binding_rate_limit_and_no_token_logging`；本地部署（item 89）：`smoke/header-matrix.txt`、`smoke/public-site.referrer-count.txt`、`smoke/preview.referrer-count.txt`、`smoke/admin-root.txt`、`smoke/admin-me.headers.txt`、`smoke/admin-docs.status.txt`、`13-nginx-templates.txt` | 本地已通过：站点/静态 CSP/HSTS/nosniff/Permissions/strict-origin、`/public/v1` 与 `/preview` 单份 `no-referrer`、管理端 no-store + CSP + X-Frame-Options + `/docs`/`/openapi.json` 404。仍 PARTIAL：生产 HTTPS/HSTS 与 CDN 覆盖未实测；需部署轨道用仓库模板重跑本地部署并归档证据。管理端模板、CSP 显式媒体域、meta/_headers 单一来源与 `/srv/cms/releases/current` 路径已由 PR #44/#47 合入 main（cdc3c98）；`img-src` 的 `data:`/`blob:` 已按 AC-SEC-19 第 5 条复核为本地预览例外 |
| AC-SEC-20 管理面收敛 | P1 | ✅ PASS | `test_security_hardening.py::test_management_responses_are_not_cacheable`、`::test_production_disables_docs_and_rejects_default_database_credentials`；`test_errors.py::test_error_details_are_filtered_by_allowlist`、`::test_unexpected_error_returns_internal_error_without_leak` | 无 |
| AC-SEC-21 CI 安全扫描 | P1 | ✅ PASS | `main` `ci.yml` 的 `sast` job（bandit 1.8.6，`ci-gate` 必需项，上传 `sast-evidence`）；main run 46855360369：SAST、gitleaks、Python dependency audit、SBOM 均通过 | 如需豁免，按 `# nosec` 记录理由与到期日；当前无豁免 |
| AC-SEC-22 依赖与供应链 | P1 | ✅ PASS | `requirements.lock`；CI `supply_chain` job 按锁文件 audit 并生成/上传 CycloneDX SBOM；`test_security_hardening.py::test_supply_chain_gate_and_audit_grants_are_least_privilege`；Actions SHA/Dependabot | 锁文件未生成 hash、后端安装仍用 pyproject 范围为 LOW |
| AC-SEC-23 启动期配置校验 | P1 | ✅ PASS | `test_config.py` 全量通过；`test_security_hardening.py::test_production_rejects_encoded_or_case_variant_default_credentials`、`::test_production_allows_non_default_database_credentials`；`config.py` 使用 `make_url` 解析 user/password | 无 |
| AC-SEC-24 媒体删除/引用保护 | P1 | ✅ PASS | `test_media.py::test_media_referenced_by_article_cannot_be_deleted`、`::test_media_reference_with_query_and_fragment_still_blocks_delete`；区块媒体引用保存时登记 | 无 |

## 3. 未关闭 P0（上线阻断）

无。AC-SEC-14 已由本地部署证据关闭（第 9.1 节）；生产环境仍需复验真实媒体域名/TLS/CDN 是否保留 `Content-Disposition`/`nosniff`，但不再作为代码或部署配置缺口。

## 4. 未关闭 P1 / 部署证据

| 项 | 缺口 | 需完成 |
| --- | --- | --- |
| AC-SEC-19 | 生产 HTTPS/HSTS 与 CDN 覆盖未实测；预览 200 响应的 CSP 未由首次烟雾直接留证；需用仓库模板重跑本地部署证据。管理端模板、CSP 显式媒体域、meta/_headers 单一来源与 `/srv/cms/releases/current` 路径已由 PR #44/#47 合入 main（cdc3c98）；`data:`/`blob:` 例外已复核（第 9.6 节） | 部署轨道用仓库模板重跑本地部署并归档管理端模板/CSP 媒体域/current 证据；生产/预发 HTTPS 环境按 `docs/deployment.md` 9.2.1 验证 CSP/HSTS/Permissions/Referrer/nosniff；确认 CDN 不覆盖 `/public/v1`、`/preview` 的 `no-referrer` |
| 部署：真实 IP/可信反代 | 本地已留证 Nginx 以 `$remote_addr` 覆盖 XFF、伪造 XFF 未进入审计；生产仍需在真实代理链复验 | 部署流水线强制可信代理覆盖 XFF；完成真实 IP 证据 |
| 部署：审计 DB 授权 | 本地已留证应用账号 `audit_logs` 仅 SELECT/INSERT、cleanup 仅 SELECT/DELETE、UPDATE/DELETE 被拒；生产账号/主机仍需 DBA 执行 | 在生产 DB 执行 `scripts/audit_grants.sql` 并用 `SHOW GRANTS` 归档；验证 cleanup 账号可分批清理 |
| LOW：manifest/内容 ID | `content.json` 已去 tag ID，但 `manifest.json` 重新包含 resource_id/revision_id，`channel_id`/site/channel ID 仍在 | 确认 manifest 最小化口径；若 M5 要求去除内部 ID，需补齐（不阻断） |
| LOW：缓存 key 拼接 | 缓存 key 已 SHA-256；`articles` 前缀仍以 `:` 拼接参数（哈希前仅用于构造，无存储碰撞） | 可保留；无需阻断 |

## 5. 证据可追溯性

- `docs/traceability.json`（`main` @ `10d0e8a`）仍未 covered：`AC-010`、`AC-020`、`AC-029`、`AC-030`（均 P1，`pending_milestone`，均非 AC-SEC 安全项）；`AC-023`、`AC-027` 为 `gate` 状态，已绑定 CI 脚本。**M5 “证据可追溯”条件仍未完全满足。**
- **PR #36** 已 squash 合并为 `main` @ `40d43c7`（原 head 24147b8）；**PR #38** 已合并为 `main` @ `9788763`；**PR #43** 已合并为 `main` @ `10d0e8a`；`docs/traceability.json` 与 `scripts/check_traceability.py` 的冲突已解决。
- **AC-SEC-14/19 部署层证据边界**：PR #35 的 web E2E 使用 `web/tests/e2e/support.ts` 自建静态/媒体服务器，其响应头由测试服务器提供，**不能代表 deploy/nginx 模板已生效**；PR #42 的 `scripts/check_nginx_templates.sh --docker` 只在本地 `nginx:1.28-alpine` 容器验证模板，也**不是真实部署环境**。第 9 节的本地部署测试（item 89）提供了真实 Nginx 运行证据：AC-SEC-14 据此关闭；AC-SEC-19 仅关闭本地可验证部分，管理端模板入仓与生产 HTTPS/CDN 复验仍未完成。

## 6. M5 退出结论

| 条件 | 结果 |
| --- | --- |
| required check 全绿 | ✅（`main` @ `10d0e8a` run 46855360369：8/8 + `ci-gate`） |
| P0/P1 无未关闭项 | ❌（P0：无；P1：AC-SEC-19；生产 HTTPS/CDN/管理端模板与真实 IP/审计 DB 授权复验） |
| 证据可追溯 | ⚠️（本记录已映射测试；`traceability.json` 的 AC-010/020/029/030 仍为 `pending_milestone`） |

**结论：M5 安全验收未通过，不得据此上线。** 软件侧安全实现与 CI 门禁已完成（AC-SEC-10/23、M-2/M-3、SAST 等均已关闭），AC-SEC-14 已由本地部署证据关闭；剩余安全阻断为 AC-SEC-19 的生产 HTTPS/HSTS 与 CDN 覆盖复验（本地模板/CSP 媒体域/current/双来源已由 #44/#47 合入，待部署轨道用仓库模板重跑证据归档）及真实 IP/审计 DB 授权的生产复验，另有 `traceability.json` 的 4 条 P1 非安全条目同步。完成第 4 节与第 9 节复验项后重新执行本验收。

## 7. 软件侧完成 / 部署后补证边界

| 项目 | 软件侧状态 | 部署后需补证 |
| --- | --- | --- |
| AC-SEC-14 媒体交付 | 解码限制、nosniff/PDF attachment 配置与模板已提交；本地部署实测通过（第 9.1 节） | 生产复验真实媒体域名/TLS/CDN 是否保留 `Content-Disposition`/`nosniff`，统一媒体存储与 current 路径 |
| AC-SEC-19 安全响应头 | 页面/静态 `strict-origin-when-cross-origin`、`/public/v1` 与 `/preview` `no-referrer` 已实现；本地部署头验证通过（第 9.2 节）；管理端 CSP 由 PR #47（已合并）统一 meta/_headers 来源，模板与 current 路径由 PR #44（已合并）入仓，`data:`/`blob:` 例外已复核（第 9.6 节） | 部署轨道用仓库模板重跑本地部署并归档证据；生产 HTTPS/HSTS 与 CDN 覆盖下逐路径 `curl -I` 复验 |
| AC-SEC-18 审计 DB | 保留/清理/去敏/只追加代码与测试通过；本地 `SHOW GRANTS` 与拒绝写已留证（第 9.3 节） | 生产 DB 由 DBA 执行 `scripts/audit_grants.sql`，`SHOW GRANTS` 归档；验证独立 cleanup 账号 |
| 真实 IP/可信反代 | 本地 Nginx 以 `$remote_addr` 覆盖 XFF，伪造 XFF 未进入审计（第 9.3 节） | 生产部署流水线强制可信代理覆盖 XFF；完成真实 IP 证据 |
| 追踪链 | 安全 AC 均已绑定测试 | `AC-010/020/029/030` 四条 P1 非安全条目的 `pending_milestone` 同步 |

**不可作为部署证据**：PR #35 web E2E 的自建静态/媒体服务器、PR #42 的本地 `nginx:1.28-alpine` 容器校验、`ci-gate` 中的单元/集成测试。它们分别证明应用/产物行为与模板行为；生产响应头、数据库权限与真实 IP 必须在部署/预发环境取证。

## 8. 复验入口

1. 部署/预发环境按 `docs/deployment.md` 9.2.1 执行 `curl -I`，覆盖 `/`、`/assets/<file>`、媒体域、`/api/v1/healthz`、`/public/v1/site`、`/preview/<resource_type>/<id>`；断言 `/public/v1` 与 `/preview` 的 `Referrer-Policy: no-referrer` 只出现一次且未被放宽。
2. 验证媒体交付：图片内联、PDF `Content-Disposition: attachment`、未知类型 `application/octet-stream` 与 `X-Content-Type-Options: nosniff`。
3. 执行 `scripts/audit_grants.sql` 并归档 `SHOW GRANTS`；验证 `audit_cleanup_database_url` 独立账号可分批清理。
4. 同步 `docs/traceability.json` 中 `AC-010/020/029/030` 的测试绑定与状态，确保 `scripts/check_traceability.py` 通过。
5. 重新执行本验收；AC-SEC-19 只有管理端 Nginx 模板入仓并在生产/预发 HTTPS 环境完成 CSP/CDN 复验后才能从 PARTIAL 改为 PASS；AC-SEC-14 的生产复验属边界确认。

## 9. 本地部署证据复评（2026-12-02）

- 证据来源：item 89（本地部署测试 + AC-SEC-14/19 证据采集）；报告 `local-deploy-test/evidence/LOCAL-DEPLOY-REPORT.md`，94 个证据文件同目录。
- 代码基线：`main` @ `10d0e8a`；测试在本机 127.0.0.1 完成，未连接生产/预发、未使用生产凭据、未做 DNS/TLS/公网暴露。
- 拓扑：MySQL 8.4.11（127.0.0.1:13306）、uvicorn（:18000）、Nginx 1.28.3（公开 :18080、管理端 :18081、媒体 :18082）；releases/current 原子切换；回滚演练 v2→v1→v2。
- 关键证据：`smoke/header-matrix.txt`、`smoke/media-pdf.txt`、`smoke/media-png.txt`、`smoke/public-site.referrer-count.txt`、`smoke/preview.referrer-count.txt`、`smoke/admin-root.txt`、`smoke/admin-me.headers.txt`、`smoke/admin-docs.status.txt`、`13-nginx-templates.txt`、`10-grants-*.txt`、`11-audit-*.txt`、`12-nginx-xff.txt`。

### 9.1 AC-SEC-14：本地部署层 PASS

- PDF：`application/pdf` + `Content-Disposition: attachment` + `X-Content-Type-Options: nosniff`；PNG：`image/png` 内联、无下载头；媒体独立入口（:18082）与独立根目录；`.svg`/`.html` 404；管理端 `/media/*` 404。
- 结论：AC-SEC-14 由 PARTIAL 改为 ✅ PASS（本地部署证据）。
- 生产复验（边界）：真实媒体域名/TLS/CDN 是否保留 `Content-Disposition`/`nosniff`；生产媒体存储路径；独立域名/路径的最终拓扑。

### 9.2 AC-SEC-19：本地部署层 PARTIAL

本地通过：

- 站点页面/静态（`/`、`/sitemap.xml`、`/robots.txt`、`/assets/*`）：CSP、HSTS、nosniff、`strict-origin-when-cross-origin`、Permissions 齐全；`script-src 'self'` 无 `unsafe-inline`/`unsafe-eval`；`img-src` 未使用 `https:` 通配。
- `/public/v1/site`：`Referrer-Policy: no-referrer` 恰好 1 份、`cache-control: no-store`、CSP/HSTS/nosniff/Permissions 齐全。
- `/preview`：`no-referrer` 1 份、`no-store`、nosniff、`X-Robots-Tag`；预览 HTML CSP（`default-src 'none'`）由 `scripts/check_nginx_templates.sh --docker` 模板校验与应用测试覆盖；本次 preview curl 为 401（`PREVIEW_INVALID`），未直接留证 200 HTML CSP。
- 管理端：`no-store`、CSP（`frame-ancestors 'none'`）、`X-Frame-Options: DENY`、HSTS、Permissions（含 `payment=()`）、nosniff；`/docs`、`/openapi.json`、`/media/*` 边缘 404；未登录 `/api/v1/auth/me` 401 + no-store。
- HSTS 头在 HTTP 回环响应中存在，但 HTTP 下浏览器不会执行 HSTS。

保持 PARTIAL 的原因：

1. 管理端 Nginx 配置为本地临时配置；`main` 与 `deploy-blockers` 分支均无 `deploy/nginx/admin.conf.example`，管理端部署头不可从仓库复现（`evidence/nginx-config/conf.d/admin.conf` 为未提交临时文件）。
2. 本地仅 HTTP，未验证 HTTPS/TLS、证书链与 HSTS 实际行为；`CMS_ENV=dev`（生产要求 https/secure cookie）。
3. 未验证 CDN/边缘是否重写/叠加 CSP、Referrer、HSTS；`/public/v1` 与 `/preview` 的 `no-referrer` 只证明本地 Nginx 单份。
4. 管理端 CSP 由 PR #47（已合并）统一为单一来源（`ADMIN_CONTENT_SECURITY_POLICY`，构建期 meta 与 `_headers` 逐字一致）；`img-src` 的 `data:`/`blob:` 经复核为本地预览例外（第 9.6 节）。管理端模板与 `/srv/cms/releases/current` 路径由 PR #44（已合并）入仓，部署模板已同步显式媒体域。
5. `site.conf.example` root `/srv/cms/current` 与代码/Worker `/srv/cms/releases/current` 未统一；本次按代码路径。
6. 生产真实 IP/可信反代与审计 DB 授权需复验（本地证据见 9.3）。

### 9.3 其他本地证据（AC-SEC-18 / 真实 IP）

- `cms_app_test` 对 `audit_logs` 仅 `SELECT/INSERT`；`UPDATE`/`DELETE` 均 `ERROR 1142`；`cms_cleanup_test` 仅 `SELECT/DELETE`，`INSERT`/`UPDATE` 被拒；审计行含 `client_ip`/`user_agent`/`request_id`。
- Nginx 以 `$remote_addr` 覆盖 `X-Forwarded-For`；伪造 `198.51.100.99` 未进入审计，记录为 `127.0.0.1`。
- 生产仍需 DBA 在真实账号/主机执行 `scripts/audit_grants.sql` 并归档 `SHOW GRANTS`；部署流水线强制可信代理覆盖 XFF。

### 9.4 偏离项（本地相对 runbook）

1. HTTP 而非 HTTPS；2. `CMS_ENV=dev`；3. 路径本地化（`/tmp/cms-local-deploy`，端口 18000/18080-18082）；4. 管理端 Nginx 模板缺失；5. 站点 base URL 为 `https://cms.e2e.test`；6. 字体子集重生成（已恢复）；7. 部署产物与 Worker 产物并列（runbook 附录 B #4 未定稿）；8. MySQL 8.4 备份账号改用 `REPLICATION CLIENT`；9. PyMySQL 临时安装 `cryptography`；10. 回滚演练用文件系统 `current` 切换，未走 API rollback。

### 9.5 对 M5 结论的影响

- AC-SEC-14 关闭，P0 无未关闭项。
- AC-SEC-19 仍 PARTIAL（生产 HTTPS/HSTS、CDN 覆盖待复验；本地模板/CSP 媒体域/current/双来源已由 #44/#47 解决，待部署轨道重跑证据）；`data:`/`blob:` 例外本身已复核通过。
- M5 仍为 NOT PASS；剩余安全阻断仅 AC-SEC-19 及生产复验项。

### 9.6 管理端 CSP `data:`/`blob:` 例外复核（PR #47）

- 结论：接受为**本地媒体预览例外**，仅限管理端 CSP 的 `img-src`。
- 用途：`blob:` 用于媒体库、选图弹窗与文章封面在 mock 上传后展示当前会话缩略图（`web/admin/src/content/mock-media-repository.ts::createObjectUrl`）；`data:` 为同类本地预览例外（当前代码未使用，保留为同类方案；M4 评估移除时优先删除）。
- 边界：只允许出现在 `img-src`，各出现一次；不得出现在 `script-src`/`connect-src` 等其他指令；其余图片来源仅 `'self'` + 显式 `CMS_ADMIN_MEDIA_ORIGIN`；禁止 `https:`、`*` 或域名通配。
- 单一来源：`web/admin/src/security-headers.ts::ADMIN_CONTENT_SECURITY_POLICY`；构建期 meta、`dist/_headers` 与 README/Nginx 示例逐字一致，`security-headers.test.ts` 断言。
- 生产配置：构建时用 `CMS_ADMIN_MEDIA_ORIGIN` 指定真实 https origin；默认 `https://media.example.com` 只是示例域，生产不得沿用。
- 移除条件：M4 接入服务端媒体地址后评估移除 `data:`/`blob:`；移除前重新安全复核；新增图片来源必须显式配置媒体域。
- 已合入：PR #47（admin CSP 媒体域与 meta/_headers 单一来源）与 PR #44（`admin.conf.example`、`admin-security-headers.conf`、`/srv/cms/releases/current`）均已合入 main（cdc3c98）。
- 未完成：部署轨道用仓库模板重跑本地部署并归档 AC-SEC-19 本地证据；生产 HTTPS/HSTS/CDN 仍待复验。

# cms-site M5 安全验收记录（最终复评）

- 验收日期：2026-12-02
- 验收基线：`main` @ `9788763`（PR #38 合并后；包含 #35、#36、#38、#41、#42 的 M5 工作）
- CI 证据：[main ci run 46853096721](https://github.com/BiaogeAI002/cms-site/actions/runs/46853096721)（8/8 + `ci-gate`，含 `security / SAST (bandit)`、`security / supply chain (SBOM)`、`mysql migrations`、`web`）；[PR #36 ci run 46851812037](https://github.com/BiaogeAI002/cms-site/actions/runs/46851812037)（8/8 + `ci-gate`）
- CI artifacts（run 46853096721）：`backend-evidence`、`web-evidence`、`mysql-migration-evidence`、`sast-evidence`、`dependency-audit-evidence`、`gitleaks-results.sarif`、`sbom-cyclonedx`
- 验收依据：`docs/security-ac.md` AC-SEC-01…24；`docs/spec.md`；`docs/ci-gates.md` 2.4
- 验收方式：静态审查 + 既有 pytest 节点 + CI 运行/artifact 证据；本轮只更新验收文档，不改业务代码

## 1. 结论摘要

**M5 安全验收：未通过（NOT PASS）。软件侧安全实现与 CI 门禁已完成，部署层证据仍缺。**

| M5 退出条件 | 结论 | 说明 |
| --- | --- | --- |
| required check 全绿 | ✅ PASS | `main` @ `9788763` 的 ci run 46853096721：8/8 + `ci-gate` 全绿（contract、lint/pytest、web、mysql、pip-audit、SAST、gitleaks、SBOM） |
| P0/P1 安全 AC 无未关闭项 | ❌ FAIL | P0：AC-SEC-14；P1：AC-SEC-19（见第 3、4 节）；另有部署真实 IP/可信反代与审计 DB 授权留证 |
| 证据可追溯 | ⚠️ PARTIAL | `docs/traceability.json` 仍有 4 条 P1 非安全验收为 `pending_milestone`：`AC-010/020/029/030`（见第 5 节） |

**上线阻断项**：AC-SEC-14（媒体交付头部署后实测）、AC-SEC-19（管理端/SSG CSP、HSTS、Permissions-Policy 部署后实测，以及 `/public/v1`、`/preview` 的 `no-referrer` 不得被反代放宽）、真实 IP/可信反代与审计 DB 只追加授权的部署证据。

### 1.1 最终状态总览

| 状态 | AC | 说明 |
| --- | --- | --- |
| ✅ PASS | AC-SEC-01…13、15、16、17、20、21、22、23、24 | 实现、测试与 CI 证据齐备 |
| ✅ PASS（代码层） | AC-SEC-18 | 180 天保留、分批清理、去敏与只追加测试通过；生产 DB 授权与 cleanup 账号留证属部署项 |
| ⚠️ PARTIAL | AC-SEC-14、19 | 实现/配置存在，缺部署后媒体交付头与安全响应头证据 |
| ❌ FAIL | 无 | — |

**M5 期间修复/关闭**：AC-SEC-03（自审 reason）、AC-SEC-10（静态/导出清洗）、AC-SEC-16（共享限流含 unpublish）、AC-SEC-17（审计字段与采样）、AC-SEC-18（保留/清理代码层）、AC-SEC-20（no-store 与生产 `/docs` 关闭）、AC-SEC-21（SAST 接入）、AC-SEC-22（锁文件与 SBOM）、AC-SEC-23（解析式默认凭据校验）；复验 M-2（cache key SHA-256 + 列 64）与 M-3（审计采样、分批清理 + 独立 cleanup DB、unpublish 限速）已修复。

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
| AC-SEC-14 解码/交付/隔离 | P0 | ⚠️ PARTIAL | `test_media.py::test_high_resolution_decompression_bomb_is_rejected_before_decode`；`docs/deployment.md` 9.2/9.3 定义 nosniff、PDF attachment、部署 smoke | 交付头/媒体域名为部署层配置，尚无部署后 `curl -I`/实际 Nginx smoke 证据；PR #35 web E2E 的 `web/tests/e2e/support.ts` 自建静态/媒体服务器只证明应用/产物行为，不能作为部署层已实测。媒体独立域名仍为未决假设。P0 阻断 |
| AC-SEC-15 CSRF | P1 | ✅ PASS | `test_auth.py::test_csrf_is_required_and_mismatch_is_forbidden`；契约检查强制 CSRF 头声明 | 无 |
| AC-SEC-16 限流/边界 | P1 | ✅ PASS | `test_shared_runtime.py::test_rate_limit_counter_is_shared_across_sessions`、`test_mysql_concurrency.py::test_real_mysql_shared_rate_limit_and_cache_are_cross_session`、`test_security_hardening.py::test_upload_publish_and_preview_creation_share_action_limits`；`test_auth.py::test_login_is_rate_limited_after_five_failures`、`test_public.py::test_preview_route_headers_binding_rate_limit_and_no_token_logging` | 共享限流/缓存已落地；unpublish 已接入 action limit |
| AC-SEC-17 审计字段/事件 | P1 | ✅ PASS | `test_audit.py::test_audit_context_covers_denial_public_read_and_preview`、`::test_public_audit_sampling_can_disable_success_and_error_writes`、`test_security_hardening.py::test_management_responses_are_not_cacheable`；`backend/app/audit.py` 统一写 `actor_role/client_ip/user_agent/request_id` | 公开读取审计按 `public_audit_sample_percent` 采样（M-3 已处理），需容量监控 |
| AC-SEC-18 保留/完整性/去敏 | P1 | ✅ PASS（代码层） | `test_audit.py::test_audit_retention_enforces_180_day_floor_and_removes_older_rows`、`test_mysql_concurrency.py::test_real_mysql_audit_app_account_is_append_only`；`scripts/purge_audit_logs.py`（`audit_cleanup_database_url` + 分批）、`scripts/audit_grants.sql` | 生产 DB 只追加授权仍需部署 B-04 留证；`audit_grants.sql` 表级 REVOKE 不覆盖 DB 级权限（LOW），文档已要求 SHOW GRANTS 核对 |
| AC-SEC-19 CSP/安全头 | P1 | ⚠️ PARTIAL | `test_public.py::test_public_reads_only_active_release_and_sets_security_headers`、`::test_preview_route_headers_binding_rate_limit_and_no_token_logging`；`docs/deployment.md` 9.2.1/9.3 与 `deploy/nginx/security-headers.conf`、`preview-headers.conf`、`public-api-headers.conf`；`scripts/check_nginx_templates.sh`（本地 `nginx:1.28-alpine` 校验） | 预览 CSP 已实现；`/public/v1` 与 `/preview` 必须保持 `Referrer-Policy: no-referrer`（PR #40；不得被反代放宽），页面/静态为 `strict-origin-when-cross-origin`；管理端/SSG CSP、HSTS、Permissions-Policy 仍无部署后 `curl -I`/实际 Nginx smoke 证据；本地容器校验只证明模板行为，不替代部署证据；管理端无 CSP |
| AC-SEC-20 管理面收敛 | P1 | ✅ PASS | `test_security_hardening.py::test_management_responses_are_not_cacheable`、`::test_production_disables_docs_and_rejects_default_database_credentials`；`test_errors.py::test_error_details_are_filtered_by_allowlist`、`::test_unexpected_error_returns_internal_error_without_leak` | 无 |
| AC-SEC-21 CI 安全扫描 | P1 | ✅ PASS | `main` `ci.yml` 的 `sast` job（bandit 1.8.6，`ci-gate` 必需项，上传 `sast-evidence`）；main run 46853096721：SAST、gitleaks、Python dependency audit、SBOM 均通过 | 如需豁免，按 `# nosec` 记录理由与到期日；当前无豁免 |
| AC-SEC-22 依赖与供应链 | P1 | ✅ PASS | `requirements.lock`；CI `supply_chain` job 按锁文件 audit 并生成/上传 CycloneDX SBOM；`test_security_hardening.py::test_supply_chain_gate_and_audit_grants_are_least_privilege`；Actions SHA/Dependabot | 锁文件未生成 hash、后端安装仍用 pyproject 范围为 LOW |
| AC-SEC-23 启动期配置校验 | P1 | ✅ PASS | `test_config.py` 全量通过；`test_security_hardening.py::test_production_rejects_encoded_or_case_variant_default_credentials`、`::test_production_allows_non_default_database_credentials`；`config.py` 使用 `make_url` 解析 user/password | 无 |
| AC-SEC-24 媒体删除/引用保护 | P1 | ✅ PASS | `test_media.py::test_media_referenced_by_article_cannot_be_deleted`、`::test_media_reference_with_query_and_fragment_still_blocks_delete`；区块媒体引用保存时登记 | 无 |

## 3. 未关闭 P0（上线阻断）

| AC | 缺口 | 需完成 |
| --- | --- | --- |
| AC-SEC-14 | 媒体交付头（PDF attachment、nosniff、媒体域）只有部署配置与本地模板校验，无部署后证据；PR #35 web E2E 自建静态/媒体服务器不能替代部署层 | 在部署/预发环境按 `docs/deployment.md` 9.2 执行 `curl -I` 或实际 Nginx smoke：图片内联、PDF 下载、未知类型 octet-stream；记录响应头证据 |

## 4. 未关闭 P1 / 部署证据

| 项 | 缺口 | 需完成 |
| --- | --- | --- |
| AC-SEC-19 | 管理端/SSG 静态产物 CSP、HSTS、Permissions-Policy 无部署后证据；管理端无 CSP；`/public/v1` 与 `/preview` 的 `no-referrer` 不得被反代覆盖 | 部署层配置并按 `docs/deployment.md` 9.2.1 归档部署后 `curl -I`/实际 Nginx smoke 证据；`public-api-headers.conf` 必须保持 `no-referrer`；本地 `scripts/check_nginx_templates.sh --docker` 只作模板校验 |
| 部署：真实 IP/可信反代 | 真实 IP/可信反代要求仅文档；`CMS_TRUST_PROXY_HEADERS=true` 若不在可信代理后会被 XFF 绕过 | 部署流水线强制代理覆盖 XFF；完成真实 IP 证据 |
| 部署：审计 DB 授权 | 应用账号只追加与独立 cleanup 账号需在实际 DB 执行并留证（B-04） | 执行 `scripts/audit_grants.sql` 并用 `SHOW GRANTS` 归档；验证 cleanup 账号可分批清理 |
| LOW：manifest/内容 ID | `content.json` 已去 tag ID，但 `manifest.json` 重新包含 resource_id/revision_id，`channel_id`/site/channel ID 仍在 | 确认 manifest 最小化口径；若 M5 要求去除内部 ID，需补齐（不阻断） |
| LOW：缓存 key 拼接 | 缓存 key 已 SHA-256；`articles` 前缀仍以 `:` 拼接参数（哈希前仅用于构造，无存储碰撞） | 可保留；无需阻断 |

## 5. 证据可追溯性

- `docs/traceability.json`（`main` @ `9788763`）仍未 covered：`AC-010`、`AC-020`、`AC-029`、`AC-030`（均 P1，`pending_milestone`，均非 AC-SEC 安全项）；`AC-023`、`AC-027` 为 `gate` 状态，已绑定 CI 脚本。**M5 “证据可追溯”条件仍未完全满足。**
- **PR #36** 已 squash 合并为 `main` @ `40d43c7`（原 head 24147b8）；**PR #38** 已合并为 `main` @ `9788763`；`docs/traceability.json` 与 `scripts/check_traceability.py` 的冲突已解决。
- **AC-SEC-14/19 部署层证据边界**：PR #35 的 web E2E 使用 `web/tests/e2e/support.ts` 自建静态/媒体服务器，其响应头由测试服务器提供，**不能代表 deploy/nginx 模板已生效**；PR #42 的 `scripts/check_nginx_templates.sh --docker` 只在本地 `nginx:1.28-alpine` 容器验证模板，也**不是真实部署环境**。两者只证明应用/产物与模板行为；AC-SEC-14 的媒体 `Content-Disposition`/`nosniff` 与 AC-SEC-19 的管理端/SSG CSP/HSTS/Permissions-Policy 仍需在部署环境用 `curl -I` 或实际 Nginx smoke 取证；在归档前两者保持 PARTIAL/未关闭。

## 6. M5 退出结论

| 条件 | 结果 |
| --- | --- |
| required check 全绿 | ✅（`main` @ `9788763` run 46853096721：8/8 + `ci-gate`） |
| P0/P1 无未关闭项 | ❌（P0：AC-SEC-14；P1：AC-SEC-19；部署真实 IP/审计 DB 授权证据） |
| 证据可追溯 | ⚠️（本记录已映射测试；`traceability.json` 的 AC-010/020/029/030 仍为 `pending_milestone`） |

**结论：M5 安全验收未通过，不得据此上线。** 软件侧安全实现与 CI 门禁已完成（AC-SEC-10/23、M-2/M-3、SAST 等均已关闭）；剩余工作为 AC-SEC-14/19 的部署证据、真实 IP/可信反代与审计 DB 授权留证，以及 `traceability.json` 的 4 条 P1 非安全条目同步。完成第 3、4 节后重新执行本验收。

## 7. 软件侧完成 / 部署后补证边界

| 项目 | 软件侧状态 | 部署后需补证 |
| --- | --- | --- |
| AC-SEC-14 媒体交付 | 解码限制、nosniff/PDF attachment 配置与模板已提交 | 部署/预发环境 `curl -I`：图片内联、PDF attachment、未知类型 octet-stream |
| AC-SEC-19 安全响应头 | 页面/静态 `strict-origin-when-cross-origin`、`/public/v1` 与 `/preview` `no-referrer` 已实现；Nginx 片段与本地容器校验通过 | 真实部署环境 `curl -I` 逐路径验证 CSP/HSTS/Permissions/nosniff/Referrer，且 `/public/v1` 的 `no-referrer` 只有一份、未被反代放宽 |
| AC-SEC-18 审计 DB | 保留/清理/去敏/只追加代码与测试通过 | 生产 DB 执行 `scripts/audit_grants.sql`，`SHOW GRANTS` 归档；验证独立 cleanup 账号 |
| 真实 IP/可信反代 | 配置与文档就绪 | 部署流水线强制覆盖 XFF；完成真实 IP 证据 |
| 追踪链 | 安全 AC 均已绑定测试 | `AC-010/020/029/030` 四条 P1 非安全条目的 `pending_milestone` 同步 |

**不可作为部署证据**：PR #35 web E2E 的自建静态/媒体服务器、PR #42 的本地 `nginx:1.28-alpine` 容器校验、`ci-gate` 中的单元/集成测试。它们分别证明应用/产物行为与模板行为；生产响应头、数据库权限与真实 IP 必须在部署/预发环境取证。

## 8. 复验入口

1. 部署/预发环境按 `docs/deployment.md` 9.2.1 执行 `curl -I`，覆盖 `/`、`/assets/<file>`、媒体域、`/api/v1/healthz`、`/public/v1/site`、`/preview/<resource_type>/<id>`；断言 `/public/v1` 与 `/preview` 的 `Referrer-Policy: no-referrer` 只出现一次且未被放宽。
2. 验证媒体交付：图片内联、PDF `Content-Disposition: attachment`、未知类型 `application/octet-stream` 与 `X-Content-Type-Options: nosniff`。
3. 执行 `scripts/audit_grants.sql` 并归档 `SHOW GRANTS`；验证 `audit_cleanup_database_url` 独立账号可分批清理。
4. 同步 `docs/traceability.json` 中 `AC-010/020/029/030` 的测试绑定与状态，确保 `scripts/check_traceability.py` 通过。
5. 重新执行本验收；AC-SEC-14/19 只有部署后证据归档后才能从 PARTIAL 改为 PASS。

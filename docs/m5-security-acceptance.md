# cms-site M5 安全验收记录

- 验收日期：2026-12-02
- 验收基线：`main` @ `b558b668a3cc931d3f21c1df823560e6eed5b61b`
- CI 证据：[ci run 46840384570](https://github.com/BiaogeAI002/cms-site/actions/runs/46840384570)（`lint/typecheck/pytest`、`contract/traceability`、`web`、`mysql migrations`、`gitleaks`、`pip-audit`、`ci-gate` 7/7 success）
- 验收依据：`docs/security-ac.md` AC-SEC-01…24；`docs/spec.md`；`docs/ci-gates.md` 2.4；M1–M4 已合并实现
- 验收方式：静态审查 + 既有 pytest 节点 + CI 运行证据；本轮不改业务代码

## 1. 结论摘要

**M5 安全验收：未通过（NOT PASS）。**

| M5 退出条件 | 结论 | 说明 |
| --- | --- | --- |
| required check 全绿 | ✅ PASS | 基线提交 CI 7/7 success；分支保护配置需在 GitHub 设置中留证 |
| P0/P1 安全 AC 无未关闭项 | ❌ FAIL | 3 项 P0 为 PARTIAL，8 项 P1 未关闭（见第 3、4 节） |
| 证据可追溯 | ⚠️ PARTIAL | 本记录映射了测试节点；但 `docs/traceability.json` 仍有 P0/P1 条目停留在 `planned/pending_milestone` |

**上线阻断项**：AC-SEC-03（自审错误码契约）、AC-SEC-10（读取时二次校验/渲染组件一致性）、AC-SEC-14（媒体交付头实测证据）；以及 P1 中的共享限流/缓存、公开读取审计、真实 IP/可信反代、SSG/管理端 CSP 与安全头、SAST、审计保留/只追加、生产默认数据库凭据校验。

### 1.1 `m5/hardening` 复验覆盖（2026-12-02）

以下项目已由 `m5/hardening` 实现并补集成测试；本记录保留基线表格作为原始审计快照：

| AC | 复验状态 | 实现与测试 |
| --- | --- | --- |
| AC-SEC-03 | ✅ PASS | 自审 reason 统一为 `SELF_REVIEW_FORBIDDEN`；`test_review_workflow.py` 页面/文章及创建者/最后编辑者/提交者矩阵通过 |
| AC-SEC-10 | ✅ PASS | 公开文章读取与预览均对 `body_html` 执行 `sanitize_html`；篡改快照 XSS 回归用例通过 |
| AC-SEC-16 | ✅ PASS | 登录、公开、预览、上传、发布、预览创建均使用 `shared_rate_limits` 原子计数；SQLite/真实 MySQL 跨 session 测试通过 |
| AC-SEC-17 | ✅ PASS | `audit_logs` 增加 `actor_role/client_ip/user_agent`；权限拒绝、公开读取、预览签发/访问审计有测试 |
| AC-SEC-18 | ✅ PASS | `purge_audit_logs` 强制 180 天下限；真实 MySQL 验证应用账号只能 INSERT/SELECT，UPDATE/DELETE 被拒 |
| AC-SEC-20 | ✅ PASS | 管理端 `Cache-Control: no-store`；生产 `/docs` 404 有测试 |
| AC-SEC-22 | ✅ PASS | `requirements.lock` 固定依赖；CI 按锁文件 audit 并生成 CycloneDX SBOM |
| AC-SEC-23 | ✅ PASS | 生产默认数据库凭据启动拒绝；既有 secret/cookie/CORS/HTTPS 校验保持通过 |

仍未关闭：AC-SEC-14（部署媒体头 smoke）、AC-SEC-19（管理端/SSG CSP 与安全头部署证据）、AC-SEC-21（SAST 选型与接入）。这些属于部署/工具链决策，不由本后端加固 PR 虚标关闭。

## 2. AC-SEC-01…24 逐条验收

状态定义：PASS = 实现与证据齐备；PARTIAL = 实现存在但要求项/证据不全；FAIL = 未实现或无证据。

| AC | 优先级 | 状态 | 主要证据（测试节点 / 代码 / CI） | 未关闭或备注 |
| --- | --- | --- | --- | --- |
| AC-SEC-01 管理端默认拒绝 | P0 | ✅ PASS | `backend/tests/test_auth.py::test_management_endpoints_require_session`、`::test_every_runtime_management_operation_requires_session`；`backend/app/api/router.py` 默认挂载 `require_session/require_csrf`；契约检查 `scripts/check_contract.py` | 无 |
| AC-SEC-02 权限矩阵 | P0 | ✅ PASS | `test_auth.py::test_role_matrix_and_logout_revocation`、`::test_role_permission_sets_match_spec`、`::test_endpoint_permission_matrix_representatives`；`backend/app/security/dependencies.py`；契约权限集合 | 无 |
| AC-SEC-03 所有权/职责分离 | P0 | ⚠️ PARTIAL | `test_auth.py::test_author_cannot_read_or_update_another_authors_draft`；`test_review_workflow.py::test_review_four_eyes_reject_and_withdraw`、`::test_last_editor_cannot_approve_page_or_article`、`::test_review_action_matrix_audits_transition` | **自审 reason 契约不一致**：AC/spec/acceptance-tests 要求 `SELF_REVIEW_FORBIDDEN`，实现与测试使用 `REVIEW_SELF`（`backend/app/cms/content/workflow.py:68`）。需统一为 spec 值并更新测试/契约 |
| AC-SEC-04 会话安全 | P0 | ✅ PASS | `test_auth.py::test_login_sets_secure_attributes_and_me_returns_session`、`::test_login_rotates_prior_cookie_and_rejects_untrusted_origin`；`test_config.py::test_production_rejects_insecure_cookie`、`::test_production_rejects_non_httponly_cookie`、`::test_samesite_none_requires_secure_cookie` | 无 |
| AC-SEC-05 密码与登录 | P0 | ✅ PASS | `test_auth.py::test_invalid_and_unknown_login_are_indistinguishable`、`::test_login_is_rate_limited_after_five_failures`、`::test_login_ip_limit_blocks_email_rotation`；`backend/app/security/passwords.py`（Argon2id m=19MiB/t=2/p=1、dummy hash、rehash） | 无 |
| AC-SEC-06 模型/仓储 site_id | P0 | ✅ PASS | `test_content.py::test_repository_scope_returns_not_found_for_cross_site`；`backend/app/models.py` 复合 `(site_id, id)` 键与含 `site_id` 唯一约束；迁移 0002–0005 | 无自动化“无 site_id 查询”守卫，依赖代码评审 |
| AC-SEC-07 跨站 404 | P0 | ✅ PASS | `test_content.py::test_repository_scope_returns_not_found_for_cross_site`（channel/page/article/media 读写删）；公开/预览按 `settings.site_id` | 公开端跨站用例建议补测 |
| AC-SEC-08 站点上下文 | P0 | ✅ PASS | `settings.site_id` 固定站点；公共/预览/管理查询均带 site 条件；`test_public.py::test_public_reads_only_active_release_and_sets_security_headers` | 无 |
| AC-SEC-09 富文本入库清洗 | P0 | ✅ PASS | `test_content.py::test_article_tags_sanitization_and_update`、`::test_richtext_whitelist_payload_matrix`、`::test_image_src_filter_uses_parsed_attributes`；nh3 + `attribute_filter` | 无 |
| AC-SEC-10 渲染与输出防线 | P0 | ⚠️ PARTIAL | `test_public.py::test_preview_route_headers_binding_rate_limit_and_no_token_logging`（预览 CSP）；`web/eslint.config.js` 禁止 `v-html`；`web/site/src/html/SafeRichText.ts` | **未实现读取时对 `body_html` 的二次防御性校验**（公开 API 直接返回快照）；预览使用服务端 `SimpleTemplateRenderer`，公开站点使用前端 `SafeRichText`，非同一渲染组件；SSG 静态 CSP 仍属部署层。P0 阻断 |
| AC-SEC-11 链接/图片/表格白名单 | P0 | ✅ PASS | `test_content.py::test_richtext_whitelist_payload_matrix`、`::test_image_src_filter_uses_parsed_attributes`；`test_contract.py::test_navigation_url_whitelist_pattern`、`::test_seo_urls_reject_non_http_schemes` | 无 |
| AC-SEC-12 magic number | P0 | ✅ PASS | `test_media.py::test_media_rejects_unsupported_corrupt_and_unsafe_files`、`::test_media_accepts_all_supported_magic_numbers` | 无 |
| AC-SEC-13 大小/文件名/路径 | P0 | ✅ PASS | `test_media.py::test_media_size_limit_uses_configuration`；非法文件名/路径用例在 `::test_media_rejects_unsupported_corrupt_and_unsafe_files` | 无 |
| AC-SEC-14 解码/交付/隔离 | P0 | ⚠️ PARTIAL | `test_media.py::test_high_resolution_decompression_bomb_is_rejected_before_decode`；`docs/deployment.md:645/666/858` 定义 nosniff、PDF attachment、部署 smoke | 交付头/媒体域名为部署层配置，尚无执行过的 smoke 证据；媒体独立域名仍为未决假设。P0 阻断 |
| AC-SEC-15 CSRF | P1 | ✅ PASS | `test_auth.py::test_csrf_is_required_and_mismatch_is_forbidden`；契约检查强制 CSRF 头声明 | 无 |
| AC-SEC-16 限流/边界 | P1 | ⚠️ PARTIAL | `test_auth.py::test_login_is_rate_limited_after_five_failures`、`::test_login_ip_limit_blocks_email_rotation`；`test_public.py::test_preview_route_headers_binding_rate_limit_and_no_token_logging`（预览/公开 IP 限流）；`test_main.py::test_json_body_is_rejected_before_parsing`、`::test_multipart_body_is_rejected_before_parser` | 上传/发布/预览创建接口未限速；公开/预览限速为进程内，共享存储未落地；`docs/deployment.md:457/497` 列 M5 阻断 |
| AC-SEC-17 审计字段/事件 | P1 | ⚠️ PARTIAL | `test_review_workflow.py::test_review_action_matrix_audits_transition`；`test_auth.py::test_long_request_id_is_persisted_in_audit`；`AuditLog` 含 action/from_state/to_state/request_id/occurred_at | `AuditLog` 缺 IP、User-Agent、角色快照；权限拒绝事件未审计；预览访问未审计；`docs/spec.md`/deployment 仅计划 |
| AC-SEC-18 保留/完整性/去敏 | P1 | ⚠️ PARTIAL | 审计 `redacted_diff` 不含密码/令牌；`docs/deployment.md:503/511` 定义 180 天清理与审计账户 | 清理任务与数据库只追加授权（B-04）未实施/无证据；无清理任务测试 |
| AC-SEC-19 CSP/安全头 | P1 | ⚠️ PARTIAL | `test_public.py::test_public_reads_only_active_release_and_sets_security_headers`、`::test_preview_route_headers_binding_rate_limit_and_no_token_logging`；`docs/deployment.md:644-648` 配置 HSTS/CSP/Permissions | 预览 CSP 已实现；管理端与 SSG 静态产物 CSP/HSTS/Permissions-Policy 仅部署配置，无执行证据；管理端无 CSP |
| AC-SEC-20 管理面收敛 | P1 | ⚠️ PARTIAL | `test_errors.py::test_error_details_are_filtered_by_allowlist`、`::test_unexpected_error_returns_internal_error_without_leak`；`main.py` 生产关闭 `/docs` | 管理端响应缺 `Cache-Control: no-store`；无 prod 模式 `/docs` 404 的 pytest 证据 |
| AC-SEC-21 CI 安全扫描 | P1 | ⚠️ PARTIAL | CI run 46840384570：`security / gitleaks`、`security / Python dependency audit` success；`docs/deployment.md` 记录 PR #7 | **SAST（bandit/semgrep）未接入**（`docs/security-ac.md:282/367` 明确未关闭） |
| AC-SEC-22 依赖与供应链 | P1 | ⚠️ PARTIAL | `.github/workflows/ci.yml` Actions 按 SHA 固定；Dependabot 配置（PR #15）；`web/pnpm-lock.yaml` | 后端无依赖锁定文件/SBOM；Actions 覆盖与分支保护需人工留证 |
| AC-SEC-23 启动期配置校验 | P1 | ⚠️ PARTIAL | `test_config.py` 全量通过；`Settings` 校验 secret/cookie/CORS/media/preview URL | **默认数据库凭据（B-01）未校验**：`docs/deployment.md:472` 明确未实施；生产可使用 `cms:cms` 默认值启动 |
| AC-SEC-24 媒体删除/引用保护 | P1 | ✅ PASS | `test_media.py::test_media_referenced_by_article_cannot_be_deleted`、`::test_media_reference_with_query_and_fragment_still_blocks_delete`；区块媒体引用保存时登记 | 无 |

## 3. 未关闭 P0（上线阻断）

| AC | 缺口 | 需完成 |
| --- | --- | --- |
| AC-SEC-03 | 自审 403 的 `details.reason` 使用 `REVIEW_SELF`，与 spec/AC-SEC/验收测试文档要求的 `SELF_REVIEW_FORBIDDEN` 不一致 | 统一 reason 值（建议代码改为 spec 值），同步测试、契约/追踪链与前端分支 |
| AC-SEC-10 | 缺少读取时 `body_html` 二次校验；预览与公开页使用不同渲染组件；SSG 静态 CSP 未实测 | API 序列化层加防御性校验与告警；统一预览/公开渲染策略；CDN/反代 CSP 实测与报告归档 |
| AC-SEC-14 | 媒体交付头（PDF attachment、nosniff、媒体域）只有部署配置文档，无执行证据 | 部署 smoke：图片内联、PDF 下载、未知类型 octet-stream；记录响应头证据 |

## 4. 未关闭 P1（M5 前关闭）

| AC | 缺口 | 需完成 |
| --- | --- | --- |
| AC-SEC-16 | 上传/发布/预览创建未限速；公开/预览限速为进程内，多 worker 放大 | 增加发布/上传限速；切换 Redis/DB 共享限流或等价边缘限流（与 `docs/deployment.md:457/497` 一致） |
| AC-SEC-17 | 审计缺 IP、User-Agent、角色快照；权限拒绝/预览访问未审计 | 扩展 `audit_logs` 字段与事件；补测试与脱敏样例 |
| AC-SEC-18 | 无 180 天保留清理；审计表只追加权限（B-04）未落地 | 实现清理任务与独立账号授权；补权限/清理测试 |
| AC-SEC-19 | 管理端/SSG 静态产物 CSP、HSTS、Permissions-Policy 无执行证据；管理端无 CSP | 部署层配置并在 M5 前归档 `curl -I` 证据；必要时后端中间件补管理端头 |
| AC-SEC-20 | 管理端 `Cache-Control: no-store` 缺失；无 prod `/docs` 测试 | 增加管理端 no-store 中间件/部署头；补 prod 模式测试 |
| AC-SEC-21 | SAST 未接入 | 选定 bandit/semgrep，加入 `ci-gate`，完成首次基线与豁免台账 |
| AC-SEC-22 | 后端无锁文件/SBOM | 提交后端依赖锁文件或等价可复现清单；保留 Actions/Dependabot 审查记录 |
| AC-SEC-23 | 生产默认数据库凭据未拒绝（B-01） | 在 `Settings` 增加 `env=prod` 默认 `cms:cms` 组合校验与测试；补部署清单 |
| 部署（AC-SEC-16/预览审计） | 真实 IP/可信反代要求仅文档；`CMS_TRUST_PROXY_HEADERS=true` 若不在可信代理后会被 XFF 绕过 | 在部署流水线中强制代理覆盖 XFF；M5 前完成真实 IP 证据与公开读取访问审计 |

## 5. 证据可追溯性

- `docs/traceability.json` 当前仍有 P0/P1 条目停留在 `pending_milestone`/`planned`：`AC-005`（P0 媒体上传）、`AC-015`（P0 发布失败/租约）、`AC-018/019/020/021`（P1 SEO/sitemap/301/JSON-LD）、`AC-028/029/030/033`。其中媒体、发布、公开/redirect 已有对应 pytest（本记录已映射），但追踪链未同步，**M5 “证据可追溯” 条件未完全满足**。建议后续单独更新 `docs/traceability.json` 与 JUnit 对账（不改业务代码）。
- 本记录引用 CI run `46840384570`；测试节点均属于该运行的 `lint / typecheck / pytest` job。部署类证据（CSP/HSTS/媒体头/真实 IP/审计授权）不在仓库 CI 内，需按 `docs/deployment.md` 上线 smoke 归档。

## 6. M5 退出结论

| 条件 | 结果 |
| --- | --- |
| required check 全绿 | ✅（run 46840384570 7/7；分支保护证据待 GitHub 设置留档） |
| P0/P1 无未关闭项 | ❌（P0：AC-SEC-03/10/14；P1：AC-SEC-16/17/18/19/20/21/22/23） |
| 证据可追溯 | ⚠️（本记录已映射测试；`traceability.json` 状态待同步） |

**结论：M5 安全验收未通过，不得据此上线。** 完成第 3、4 节 P0/P1 项、补齐部署证据并同步追踪链后，重新执行本验收。

## 7. 复验入口

1. 修复 P0/P1 后，在最新 `main` 上重跑 CI，并记录新的 CI run URL。
2. 更新 `docs/traceability.json` 中 AC-005/015/018/019/020/021/028/029/030/033 的测试绑定与状态，确保 `scripts/check_traceability.py` 通过。
3. 按 `docs/deployment.md` 上线 smoke 记录：CSP/HSTS/Permissions-Policy、媒体 PDF/nosniff、真实 IP/限流、审计清理与只追加权限。
4. 本记录只做验收登记，不修改业务代码与安全 AC 原文；新增证据以链接形式补充。

# cms-site MVP 验收测试计划

- 文档版本：M0（验收计划冻结）
- 适用范围：cms-site MVP——单站点企业官网 CMS（管理端 + 公开站点 + SSG 静态发布）
- 依据：`docs/spec.md`（M0 冻结规格）、`docs/traceability.json`（F/WF/SM/CMP/API/AC）、`contracts/openapi.yaml` 与 `contracts/openapi.lock.json`
- 安全验收：与 `docs/security-ac.md` 交叉引用；本文件定义可执行的测试步骤与证据形式，不重复定义安全要求
- 当前状态：M1–M4 功能测试已落地；M5 补齐 nightly、核心 E2E、built-site 视觉回归、SAST 与证据归档。AC 状态以 `docs/traceability.json` 为准

## 1. 目的与通过标准

把 `docs/spec.md` 第 11.5 节的 34 条验收标准（AC-001 ~ AC-034）转成可执行、可复现、可留证的验收测试，并补齐 AC 未单列但 MVP 必测的 CRUD 与降级场景。

里程碑退出标准：

1. P0 级 AC 全部通过，P1 级 AC 无失败；任何未通过项必须有书面豁免与负责人签字。
2. 每条已实现 AC 在 `docs/traceability.json` 的 `tests` 字段指向真实测试文件与用例。
3. 验收证据随 PR/CI 归档，可追溯到 AC 编号与请求 `request_id`。
4. M1 起后端核心模块覆盖率 ≥ 80%；契约锁与追踪链检查为强制门禁。

## 2. 测试层级与证据约定

| 层级 | 定义 | 工具与位置 | 证据形式 |
| --- | --- | --- | --- |
| 单元 | 纯函数或领域规则，不连数据库、不发网络请求 | 后端 pytest；前端 Vitest / Vue Test Utils | JUnit XML、用例清单、失败快照 |
| 契约 | OpenAPI 锁、`x-trace-id`/权限、运行时路径覆盖、追踪链、JSON Schema 校验 | `scripts/check_contract.py`、`scripts/check_traceability.py`、CI | CI 日志、锁文件 diff、校验报告 |
| 组件 | 单个服务或组件边界内的集成：FastAPI TestClient + MySQL 8（事务回滚）；Vue 组件挂载 | `backend/tests/`；`web/` 组件测试 | 测试报告、请求/响应快照、SQL 捕获日志 |
| E2E | 跨 API → DB → outbox Worker → SSG 产物 → 公开 HTTP 的完整链路；关键浏览器流程 | 发布链路测试、Playwright（M2 起） | HTML/sitemap/robots golden 快照、产物校验和、HTTP 断言、Playwright trace |

证据命名统一为 `<AC 编号>-<用例编号>-<证据类型>`，随测试报告归档到 CI artifact。

### 2.1 M5 GitHub Actions 证据

每次 PR、main 与 nightly 必须在交付记录中写明当前 head SHA 和对应 Actions run URL。工作流上传以下稳定 artifact：

| Artifact | 路径 | 来源 |
| --- | --- | --- |
| `backend-evidence` | `coverage.json`、`reports/junit.xml` | `quality` |
| `web-evidence` | `web/coverage`、`web/test-results/visual`、`web/test-results/visual-junit.xml`、`web/playwright-report/visual` | `web` |
| `mysql-migration-evidence` | `reports/mysql-migrations.log` | `mysql-migrations` |
| `sast-evidence` | `reports/bandit.json` | `sast` |
| `dependency-audit-evidence` | `reports/pip-audit.txt` | `dependency_audit` |
| `e2e-evidence` | `reports/junit.xml`、`web/test-results/e2e`、`web/test-results/e2e-junit.xml`、`web/playwright-report/e2e` | nightly `e2e` |
| `e2e-site-dist` | `web/site/dist` | nightly `e2e` |

视觉回归必须由 `build:release` 产物和静态服务器提供页面；核心 E2E 必须使用真实 MySQL，并通过 API 操作管理端、通过浏览器检查实际 SSG 页面。

## 3. 测试数据基线

所有集成与 E2E 用例基于同一套可重置的数据夹具，测试使用事务回滚或专用测试库，禁止连接生产库。

| 夹具 | 内容 | 说明 |
| --- | --- | --- |
| `site_a` | 名称 `CMS A`，domain `cms-a.example.test`，locale `zh-CN`，含 seo_defaults 与 organization | 主测试站点 |
| `site_b` | 名称 `CMS B`，domain `cms-b.example.test` | 仅用于站点隔离用例；MVP 无站点管理 API，测试夹具直接写库创建 |
| 用户 | `admin_a`、`editor_a`、`author1_a`、`author2_a`、`reviewer_a`，另有 `admin_b` | 密码仅存于测试环境变量；角色固定四种 |
| 频道 | `news`（一级，sort_order=10）、`news/company`（二级）、`products`（一级，含 disabled 变体） | 两级树、排序、禁用可见性 |
| 页面 | `about`（挂在 news 下）、`home`（根级特殊页面，M1 站点配置决定） | 页面即区块装配 |
| 文章 | `article-1`（news，标签 t1，封面 m1）、`article-2`（news/company） | 覆盖标签、封面、作者归属 |
| 标签 | `t1`（行业动态）、`t2`（公告） | 名称与 slug 站点内唯一 |
| 媒体 | `m1`（真实 PNG 封面）、`m2`（真实 PDF） | 另有伪装文件、超限文件、损坏文件、超大尺寸文件用于 AC-005 |
| 时钟 | 固定 `2026-01-01T00:00:00Z`，可注入推进 | 预览 TTL（30 分钟）、sitemap `lastmod` 可复现 |

夹具生成的 UUID、时间与文件均确定化；用例通过夹具名称引用数据，不硬编码资源 ID。

## 4. 用例编号与追踪写法

- 用例编号：`AT-<领域>-<序号>`，领域取 `AUTH`、`SITE`、`CH`、`PAGE`、`ART`、`TAG`、`MEDIA`、`WF`、`PREV`、`SEO`、`ISO`、`SYS`、`FE`。
- 每个用例列出追踪链：`F → WF →（SM）→ CMP → API → AC → 测试`。
- 若某场景没有独立 AC，标注 `AC 待补（GAP-xx）` 并引用规格章节；GAP 汇总见第 10 章。

## 5. AC 验收用例（AC-001 ~ AC-034）

### AC-001 未认证访问管理端统一返回 401

- 追踪链：F-001/F-002 → WF-002 → CMP-002 → API-003/004/014/025/039/046/047 → AC-001
- 层级：组件
- 前置数据：无会话；另备一个已过期会话；资源 ID 分「存在」与「不存在」两组
- 步骤：
  1. 不带 Cookie 请求 `GET /api/v1/auth/me`、`GET /api/v1/site`、`GET /api/v1/pages`、`GET /api/v1/articles`、`GET /api/v1/media`、`GET /api/v1/publishing/releases`。
  2. 不带 Cookie 请求 `POST /api/v1/publishing/releases`。
  3. 用过期会话重复步骤 1。
  4. 分别请求存在与不存在的页面 ID（`GET /api/v1/pages/{page_id}`）。
- 预期结果：全部返回 401 `UNAUTHENTICATED`；统一错误结构含 `request_id`；存在与不存在资源的响应无可区分差异；不返回资源名称、数量等细节。
- 证据形式：pytest 参数化 JUnit XML + 响应 JSON 快照（含 `X-Request-ID` 比对）。

### AC-002 四角色权限矩阵生效且越权返回 403

- 追踪链：F-002 → WF-002 → CMP-002 → 全部受保护端点（按权限码抽样） → AC-002
- 层级：组件（参数化矩阵）
- 前置数据：admin/editor/author/reviewer 各一账号；`author1_a` 与 `author2_a` 的草稿各一；每类资源至少一条
- 步骤：
  1. 按规格 4.2 权限矩阵，对每个权限码选取代表性端点执行角色 × 端点请求。
  2. `author1_a` 修改 `author2_a` 的草稿；`reviewer_a` 创建或修改内容；`author1_a` 尝试发布/下线。
  3. 记录每次请求的状态码与错误 `details`。
- 预期结果：允许项成功；越权项返回 403 `FORBIDDEN`；`details.required_permission` 与端点声明一致；所有权错误 `reason=OWNERSHIP_REQUIRED`；自审场景 `reason=SELF_REVIEW_FORBIDDEN`。
- 证据形式：角色 × 端点矩阵报告（CSV/HTML）+ 请求日志。

### AC-003 站点（tenant）隔离：跨 site_id 不可读写

- 追踪链：F-002 → WF-002 → CMP-002 → API-004/016/027/041 → AC-003
- 层级：组件 + 单元（仓储层）
- 前置数据：`site_a`、`site_b` 各一条页面、文章、媒体；已知 `site_b` 资源 ID
- 步骤：
  1. 用 `site_a` 会话对 `site_b` 的页面/文章/媒体 ID 执行 GET、PATCH、DELETE。
  2. 用 `site_b` 会话反向访问 `site_a` 资源。
  3. 开启 SQL 捕获，执行各列表与详情查询，检查 WHERE 条件。
- 预期结果：跨站点读/写/删统一返回 404 `NOT_FOUND`，与「资源不存在」不可区分；所有仓储查询包含 `site_id` 条件；列表不出现其他站点数据。
- 证据形式：集成测试报告 + SQL 捕获日志（断言 `site_id` 出现在 WHERE 子句）。

### AC-004 富文本 XSS 白名单清洗

- 追踪链：F-006 → WF-006 → CMP-008 → API-026/028 → AC-004
- 层级：单元（清洗器）+ 组件（保存链路）
- 前置数据：固定载荷集——`<script>`、`<iframe>`、`onerror`/`onload` 事件属性、`href="javascript:"`、`src="data:"`、`style` 属性、`<svg onload>`、合法白名单样本（`p/strong/a/img/table` 等）
- 步骤：
  1. 直接调用清洗器处理每个载荷，比对输出。
  2. 通过 `POST /api/v1/articles` 与 `PATCH /api/v1/articles/{id}` 写入载荷，再读取返回正文。
  3. 提交超过 200,000 字符的正文。
- 预期结果：危险标签、事件属性、`javascript:`/`data:` URL 被移除；白名单标签与属性保留；外链自动补 `rel="noopener noreferrer"`；超长正文 422 `VALIDATION_ERROR`；清洗失败拒绝保存，不静默存原文。
- 证据形式：清洗器参数化单测报告 + API 响应快照。

### AC-005 媒体上传 magic number、大小与文件名安全

- 追踪链：F-007 → WF-007 → SM-005 → CMP-012 → API-040 → AC-005
- 层级：组件
- 前置数据：真实 JPEG/PNG/WebP/GIF/PDF 各一；HTML 改名 `.png`；SVG；超过 `CMS_UPLOAD_MAX_BYTES` 的文件；损坏图片；宽度超过 12,000 px 的图片；文件名含 `../`、`/`、`\` 或控制字符
- 步骤：逐个 `POST /api/v1/media` 上传，记录响应；查询媒体记录与存储目录。
- 预期结果：真实类型按 magic number 识别（`mime_type`、`sha256`、尺寸正确）；不允许类型 415 `UNSUPPORTED_MEDIA_TYPE`；超过大小限制 413 `PAYLOAD_TOO_LARGE`；危险文件名拒绝且 `storage_key` 为随机值、无路径穿越；损坏或超尺寸图片拒绝（4xx，建议 422，见 GAP-03）；SVG 一律拒绝。
- 证据形式：上传响应 JSON + media 表快照 + 存储目录清单。

### AC-006 管理端写操作 CSRF 保护

- 追踪链：F-001 → WF-001 → CMP-002 → API-005/009/015/026/036/040/047 → AC-006
- 层级：组件
- 前置数据：有效登录会话与 `csrf_token`
- 步骤：对代表性写请求分别执行：缺 `X-CSRF-Token`、错误 token、正确 token；对登录接口不带 token 发起请求。
- 预期结果：缺失或错误 token 返回 403 `FORBIDDEN`，`details.reason=CSRF_INVALID`；正确 token 通过；登录接口不要求 CSRF。
- 证据形式：参数化测试报告。

### AC-007 登录与会话安全

- 追踪链：F-001 → WF-001 → SM-004 → CMP-001 → API-001 → AC-007
- 层级：组件
- 前置数据：存在用户 `admin_a`；不存在账号 `nobody@example.test`；固定错误密码
- 步骤：错误密码与不存在账号各请求一次；1 分钟内连续失败 6 次；检查登录响应 `Set-Cookie`；查询数据库密码字段；登录前后比较会话标识。
- 预期结果：两种失败返回同一错误，不区分账号是否存在；第 6 次触发 429 `RATE_LIMITED`；Cookie 含 `HttpOnly`、`SameSite=Lax`（生产 `Secure`）；密码为 Argon2id 或 bcrypt cost≥12，非明文/MD5/SHA1；登录成功后会话标识轮换。
- 证据形式：响应与 Cookie Jar 快照 + 数据库查询结果。

### AC-008 区块协议校验

- 追踪链：F-005 → WF-005/WF-014 → CMP-007 → API-019/044/045 → AC-008
- 层级：单元
- 前置数据：合法区块 JSON；非法变体——未知 `type`、未知 `schema_version`、`deprecated` 版本新建、`config` 额外字段、非法 `slots` 键、槽位内不允许类型、重复 `id`、单页 >200 块、单槽位 >50 块、嵌套深度 >5
- 步骤：逐项执行区块校验与 `PUT /api/v1/pages/{page_id}/blocks` 保存。
- 预期结果：非法变体返回 422 `VALIDATION_ERROR` 并指出错误路径；合法保存后页面 `revision` 递增；`deprecated` 版本不可新建，但已存内容仍可读取与渲染。
- 证据形式：参数化单测报告（每变体一行，含预期错误字段）。

### AC-009 频道树最多两级且无循环

- 追踪链：F-004 → WF-004 → CMP-005 → API-009/011/013 → AC-009
- 层级：组件
- 前置数据：一级频道、二级频道各若干
- 步骤：创建三级频道；把一级频道移动到其二级子频道下；把频道移动到自己；同级重复 slug；调整 `sort_order`；删除非空频道；禁用频道后访问公开端。
- 预期结果：三级频道 422；循环或自身移动 409 `CONFLICT`；重复 slug 409；排序稳定键为 `(sort_order, id)`；删除非空频道 409；`disabled` 频道不出现在公开端。
- 证据形式：集成测试报告 + 频道树快照。

### AC-010 slug 格式、保留字与全站唯一

- 追踪链：F-004/F-006 → WF-004/WF-006 → CMP-005/CMP-009/CMP-010 → API-009/015/026/036 → AC-010
- 层级：组件
- 前置数据：页面、文章、频道、标签各一类，含已发布内容
- 步骤：提交非法 slug（大写、下划线、首尾连字符、空、超过 80 字符）；使用保留字（`api/public/preview/admin/assets/media/sitemap/robots/healthz`）；构造页面与文章共享命名空间重复；频道同级重复；标签重复；修改已发布内容 slug；把 slug 改为已被占用的路径。
- 预期结果：格式或保留字 422；重复 409；slug 变更登记 301；目标路径被占用返回 409 且不覆盖。
- 证据形式：API 响应 + redirects 记录 + 集成测试报告。

### AC-011 并发编辑乐观锁

- 追踪链：F-005/F-006 → WF-005/WF-006 → CMP-006/CMP-009 → API-017/019/028 → AC-011
- 层级：组件
- 前置数据：页面与文章各一，`revision=1`
- 步骤：用 `revision=1` 保存成功；再次用 `revision=1` 保存；并发发起两个相同 revision 的保存；分别保存页面元数据与区块。
- 预期结果：首次成功且 `revision=2`；旧 revision 返回 409 `CONFLICT`；并发仅一个成功；元数据与区块独立保存，互不覆盖。
- 证据形式：集成测试报告 + 前后 revision 快照。

### AC-012 内容状态流转合法性与审核隔离

- 追踪链：F-008 → WF-008 → SM-001 → CMP-013 → API-020~022/030~032 → AC-012
- 层级：组件（参数化）
- 前置数据：作者 A/B、编辑、审核员、管理员；内容覆盖 draft/pending_review/approved/published/offline
- 步骤：
  1. 遍历 SM-001 全部合法迁移：提交审核、撤回、驳回、通过、编辑、发布成功、下线、存在线上版本时下线。
  2. 遍历非法迁移：draft→approved、published→pending_review、offline→approved 等。
  3. 作者提交后尝试审批自己的内容；编辑审批自己最后提交的内容。
  4. 每次迁移后检查审计记录。
- 预期结果：合法迁移成功且状态正确；非法迁移 409 `CONFLICT`；自审返回 403 `SELF_REVIEW_FORBIDDEN`；审计记录含操作者、动作、前后状态、意见、`request_id`、时间。
- 证据形式：状态迁移矩阵报告 + 审计表快照。

### AC-013 预览链接授权、过期与 noindex

- 追踪链：F-009 → WF-009 → SM-003 → CMP-014 → API-024/034 → AC-013
- 层级：组件
- 前置数据：草稿页面与文章各一；有效预览令牌；另一资源 ID；可注入时钟
- 步骤：签发预览链接并访问对应资源；用同一令牌访问其他资源；推进时钟 31 分钟；篡改签名；检查预览 HTML 的 robots 输出；检查 sitemap；下线或删除内容后重试令牌。
- 预期结果：令牌仅能访问绑定资源；过期返回 401；篡改返回 403/401；预览页输出 `noindex,nofollow`；预览内容不进 sitemap；内容下线或删除后令牌失效。
- 证据形式：集成测试报告 + 预览 HTML 快照。

### AC-014 发布批次事务与幂等键

- 追踪链：F-010 → WF-010 → SM-002 → CMP-016 → API-047 → AC-014
- 层级：组件
- 前置数据：至少一条 `approved` 内容；固定 `Idempotency-Key`
- 步骤：用同一幂等键连续创建两次发布；24 小时内换用新键再创建；注入事务失败（如 outbox 写入失败）。
- 预期结果：创建返回 202；同一键返回同一 `release_id`；不同键创建新批次；`releases` 与 outbox 同事务，失败时两者都不落库。
- 证据形式：API 响应 + 数据库记录断言。

### AC-015 发布失败隔离与 Worker 租约幂等

- 追踪链：F-010 → WF-010 → SM-002 → CMP-015/CMP-016 → API-047 → AC-015
- 层级：E2E（故障注入）
- 前置数据：已上线版本 V1；构造新批次 V2
- 步骤：注入构建失败；推进租约到期；启动第二个 Worker 接管；重复投递同一 outbox 任务。
- 预期结果：失败批次状态为 `failed`；`current` 指针与线上产物校验和不变；第二个 Worker 接管成功；产物只生成一次（业务唯一键）；重复投递不重复构建。
- 证据形式：发布批次与 `job_runs` 记录 + 产物校验和前后对比 + Worker 日志。

### AC-016 下线后公开不可见且快照保留

- 追踪链：F-010 → WF-011 → SM-001/SM-002 → CMP-013/CMP-015/CMP-016 → API-023/033 → AC-016
- 层级：E2E
- 前置数据：已发布页面与文章各一
- 步骤：下线页面与文章；访问公开 URL；检查 sitemap；检查历史快照目录；回滚到下线前批次。
- 预期结果：公开访问 404；sitemap 移除对应路径；历史快照仍存在；回滚后内容恢复可见。
- 证据形式：E2E 报告 + 快照文件清单 + HTTP 断言。

### AC-017 回滚到目标发布快照

- 追踪链：F-010 → WF-012 → SM-002 → CMP-015/CMP-016 → API-049 → AC-017
- 层级：E2E
- 前置数据：两次成功发布 R1、R2，内容不同
- 步骤：调用 `POST /api/v1/publishing/rollback` 指定 R1；检查新批次与线上产物。
- 预期结果：生成 `trigger=rollback` 的新批次；线上产物校验和与 R1 快照一致；`published_revision` 更新为 R1 中的值。
- 证据形式：批次记录 + 产物校验和对比表。

### AC-018 SEO meta/canonical/OG 输出规则

- 追踪链：F-011 → WF-016 → CMP-017 → API-052/054 → AC-018
- 层级：E2E（快照测试）
- 前置数据：页面/文章组合——无 seo 字段、有 `seo.title`/`seo.description`、仅文章 `summary`、有/无封面、有/无默认 OG；长标题与长描述
- 步骤：发布后抓取页面 HTML，解析 `<head>`。
- 预期结果：按规格 8.1 回退；`canonical` 为绝对地址且不带查询串；`title` 最长 70 字符并按词边界截断；description 最长 300 字符；`og:title/og:description/og:image` 回退正确；`noindex` 内容输出 `noindex,follow`。
- 证据形式：HTML golden 快照 diff。

### AC-019 sitemap 与 robots 正确性

- 追踪链：F-011 → WF-017 → CMP-018 → API-055/056 → AC-019
- 层级：E2E
- 前置数据：2 个页面与 2 篇文章已发布，另有 1 草稿、1 下线、1 预览
- 步骤：请求 `/sitemap.xml` 与 `/robots.txt`。
- 预期结果：sitemap 仅含 `published` 内容；`lastmod` 取 `updated_at`；`changefreq`/`priority` 使用默认值（文章 weekly/0.7，页面 monthly/0.8，首页 weekly/1.0）；robots 含 `Sitemap: https://{domain}/sitemap.xml` 与 `Disallow: /api/`、`/preview/`、`/admin/`。
- 证据形式：sitemap/robots 文件快照 + XML 断言。

### AC-020 slug/频道变更生成 301 且无链式跳转

- 追踪链：F-011 → WF-017 → CMP-018 → API-057 → AC-020
- 层级：E2E
- 前置数据：已发布页面、文章、频道、标签，变更前后路径已知
- 步骤：修改页面 slug；文章换频道；修改频道 slug 与父节点；修改标签 slug；构造 A→B→C 的链式场景；构造循环场景。
- 预期结果：旧路径 301 到最终路径且只跳一次；无链式跳转与循环；循环返回 409；重定向规则随发布生成到静态产物。
- 证据形式：redirects 列表/API 响应 + 生成站点的 HTTP 断言。

### AC-021 JSON-LD Organization 与 Article

- 追踪链：F-011 → WF-016 → CMP-017 → API-052/054 → AC-021
- 层级：契约（JSON Schema 校验）
- 前置数据：已发布页面与文章详情页
- 步骤：提取 `application/ld+json` 内容；用 schema.org Organization/Article 必填字段校验。
- 预期结果：所有公开页面输出 Organization（name/url/logo/sameAs）；文章详情页额外输出 Article（headline/description/image/datePublished/dateModified/author/mainEntityOfPage/publisher）；字段值来自站点配置与内容；不存在运营人员写入的任意脚本。
- 证据形式：JSON-LD 提取文件 + Schema 校验报告。

### AC-022 统一错误格式、请求追踪与不泄露内部细节（M0 已覆盖）

- 追踪链：F-013 → WF-015（关联全端点） → CMP-020 → API-058/管理端点 → AC-022
- 层级：单元/组件（pytest）
- 前置数据：M0 应用与错误处理中间件
- 步骤：触发 404、422 与未预期 500；比较响应体 `request_id` 与 `X-Request-ID` 头。
- 预期结果：错误结构为 `{error:{code,message,details,request_id}}`；500 不包含异常文本或 SQL；响应头 `X-Request-ID` 与响应体一致。
- 证据形式：已有 pytest 用例：`test_not_found_uses_unified_error_envelope`、`test_validation_error_hides_raw_input`、`test_unexpected_error_returns_internal_error_without_leak`、`test_error_details_are_filtered_by_allowlist`。
- 状态：covered（M0）

### AC-023 契约锁、运行时覆盖与追踪链完整（M0 门禁）

- 追踪链：F-013 → WF-015 → CMP-020 → `scripts/check_contract.py` / `scripts/check_traceability.py` → AC-023
- 层级：契约
- 前置数据：仓库 CI 门禁
- 步骤：运行 `make check` / CI；在本地试验分支执行负向验证（篡改 lock、删除 `x-trace-id`、制造断链）。
- 预期结果：lock 与源契约逐字节一致；每个操作有唯一 `x-trace-id`、`x-required-permission`；运行时路径都包含在契约中；追踪链 13 F / 17 WF / 5 SM / 20 CMP / 61 API / 34 AC 无断链；负向验证会被 CI 拦截。
- 证据形式：CI 日志 + 脚本输出。
- 状态：gate（M0）

### AC-024 已发布内容与引用媒体的删除保护

- 追踪链：F-007（关联 F-005/F-006） → WF-007 → CMP-006/CMP-009/CMP-011 → API-012/018/029/043 → AC-024
- 层级：组件
- 前置数据：已发布页面与文章；被引用媒体；未引用媒体；带标签的文章；非空频道
- 步骤：删除已发布页面与文章；删除被引用媒体；删除未引用媒体；删除标签；删除非空频道。
- 预期结果：已发布内容 409（必须先下线）；被引用媒体 409；未引用媒体 204；删除标签解除文章关联但保留文章；非空频道 409。
- 证据形式：集成测试报告 + 删除前后资源状态快照。

### AC-025 健康探针可用且不依赖数据库（M0 已覆盖）

- 追踪链：F-013 → WF-015 → CMP-020 → API-058 → AC-025
- 层级：组件
- 前置数据：M0 应用；数据库不可用配置
- 步骤：请求 `GET /healthz`；断开数据库后再请求。
- 预期结果：返回 200 与 service/version；不建立数据库连接；响应始终带 `X-Request-ID`。
- 证据形式：已有 pytest 用例：`test_healthz_returns_service_status`、`test_healthz_always_returns_request_id_header`。
- 状态：covered（M0）

### AC-026 分页边界与统一列表结构

- 追踪链：F-013 → 列表端点（API-008/014/025/035/039/046） → AC-026
- 层级：组件
- 前置数据：每类资源超过 25 条
- 步骤：请求 `page=1&page_size=20`；`page_size=100`；`page=0`；`page_size=101`；空列表。
- 预期结果：响应统一为 `{items, pagination}`；`page<1` 或 `page_size>100` 返回 422；`total_pages` 计算正确；空列表返回空 `items` 且分页字段完整。
- 证据形式：参数化测试报告。

### AC-027 CI 覆盖率硬门禁：行/分支各 ≥ 80%（M0 已覆盖）

- 追踪链：F-013 → WF-015 → `scripts/check_coverage.py` → AC-027
- 层级：契约 / CI 门禁
- 前置数据：M0 仓库 CI 与覆盖率报告
- 步骤：
  1. 运行 `make test-cov` 生成 `coverage.json`。
  2. 分别构造行覆盖或分支覆盖低于 80% 的分支。
  3. 检查 CI required check 的结果。
- 预期结果：行、分支覆盖率独立判定，任一低于 80% 失败；报告缺失、空报告或读取旧报告均失败；该检查在 CI 中为必需项。
- 证据形式：CI 日志 + `coverage.json`。
- 状态：gate（M0）

### AC-028 站点配置与导航：revision、两级、URL 白名单与发布生效

- 追踪链：F-003 → WF-003 → CMP-003/CMP-004 → API-004~007 → AC-028
- 层级：组件
- 前置数据：`site_a`；admin/editor 账号；两级导航夹具
- 步骤：
  1. 读取站点配置；admin 修改 name/domain/locale/seo_defaults/organization；editor 尝试修改。
  2. 保存两级导航；提交第三级、超过 30 个子项、`javascript:` 或非 https 外链。
  3. 用过期 `revision` 保存站点配置或导航。
  4. 比较修改前后的公开端输出。
- 预期结果：仅 admin 可修改，editor 403；非法字段与 URL 422；过期 `revision` 409；第三级/超限导航 422；修改不立即上线，随下一次发布批次生效（A-12）。
- 证据形式：API 响应 + 发布前后快照对比。
- 状态：planned（M1）

### AC-029 标签 CRUD、名称/slug 唯一、删除解除关联与 301

- 追踪链：F-006 → WF-006 → CMP-010 → API-035~038 → AC-029
- 层级：组件
- 前置数据：文章与标签关联夹具
- 步骤：
  1. 创建/列表/更新/删除标签；重复名称与 slug。
  2. 删除已关联标签；修改标签 slug 后请求旧路径。
- 预期结果：名称与 slug 站点内唯一，重复 409；删除标签解除文章关联但保留文章；slug 变更登记 301 且无链式跳转；仅 editor/admin 可管理。
- 证据形式：API 响应 + 关联表与 redirects 快照。
- 状态：planned（M2）

### AC-030 频道排序、move 唯一入口、仅空频道可删、disabled 不可见

- 追踪链：F-004 → WF-004 → CMP-005 → API-008~013 → AC-030
- 层级：组件
- 前置数据：一级/二级频道夹具；非空频道；disabled 频道
- 步骤：
  1. 通过 `/channels/{id}/move` 调整父节点与排序；用 PATCH 尝试修改父节点/排序。
  2. 删除非空频道；删除空频道；将频道设为 disabled 后请求公开端。
- 预期结果：move 是唯一树结构调整入口，PATCH 不接收父节点/排序字段；最多两级、无循环；非空频道 409；disabled 频道不出现在公开端。
- 证据形式：API 响应 + 频道树快照。
- 状态：planned（M1）

### AC-031 基础 CRUD 成功路径与统一列表结构

- 追踪链：F-005/F-006/F-007 → WF-005~007 → CMP-006/CMP-009/CMP-011 → API-014~018/025~029/039~043 → AC-031
- 层级：组件
- 前置数据：页面、文章、媒体夹具；author/editor 账号
- 步骤：对页面、文章、媒体执行创建、读取、列表、更新、删除成功路径；检查分页字段。
- 预期结果：成功路径符合契约；列表统一为 `{items, pagination}`；作者仅能操作本人草稿；已发布内容删除 409（由 AC-024 约束）。
- 证据形式：API 响应 + revision/引用快照。
- 状态：planned（M1/M2）

### AC-032 草稿与未发布内容公开不可见

- 追踪链：F-012 → WF-013 → CMP-019 → API-050~054 → AC-032
- 层级：组件
- 前置数据：同 slug 的草稿/已发布/下线内容；不存在 slug
- 步骤：公开端分别请求 page/article 详情与列表。
- 预期结果：草稿、下线、不存在均 404；响应不包含草稿标题、正文或媒体信息；公开端响应只读。
- 证据形式：HTTP 响应快照 + 缓存头断言。
- 状态：planned（M3）

### AC-033 公开端未知区块跳过并告警，页面仍 200

- 追踪链：F-005 → WF-014（渲染侧关联 WF-013） → CMP-007/CMP-019 → API-052 → AC-033
- 层级：组件 + E2E
- 前置数据：已发布页面包含正常区块与当前注册表不存在的 `type`（模拟回滚或旧数据导入）；`deprecated=true` 但已存内容引用的版本
- 步骤：请求公开页面；检查 HTML、日志与响应状态。
- 预期结果：页面 200；未知区块跳过并记录 warning（输出占位注释），不返回 500；其余区块正常；`deprecated` 版本正常渲染；保存侧未知类型仍按 AC-008 返回 422。
- 证据形式：页面 HTML 快照 + 日志断言。
- 状态：planned（M3）

### AC-034 生产安全默认值与 CORS 凭证限制（M0 已覆盖）

- 追踪链：F-013 → WF-015 → CMP-020 → 配置测试 → AC-034
- 层级：单元 / 配置
- 前置数据：生产环境配置矩阵：不安全 Cookie、`SameSite=None` 未配 Secure、通配 CORS 源
- 步骤：以 `CMS_ENV=prod` 启动并加载各配置组合；检查启动结果与日志；在 dev 环境重复启动检查提示。
- 预期结果：生产环境拒绝不安全 Cookie、非 HttpOnly、`SameSite=None` 未配 Secure 与通配 CORS 源；dev 环境输出显式警告；配置失败时启动失败而非降级。
- 证据形式：已有 pytest 用例（`backend/tests/test_config.py`、`backend/tests/test_main.py`）。
- 状态：covered（M0）

## 6. 补充用例（跨 AC 场景与细节补充）

以下场景属于 MVP 范围（规格 2.1），补充覆盖 AC 之外的细节；站点配置、导航、频道、标签与基础 CRUD 已由 AC-028~AC-031 覆盖，草稿可见性与未知区块降级由 AC-032/AC-033 覆盖。

### AT-CRUD-01 站点配置读取与修改

- 追踪链：F-003 → WF-003 → CMP-003 → API-004/005 → AC-028
- 层级：组件
- 前置数据：`site_a`；admin/editor 账号
- 步骤：`GET /api/v1/site`；admin 用 `PATCH /api/v1/site` 修改 name/domain/locale/seo_defaults/organization；editor 尝试修改；提交非法 domain/locale。
- 预期结果：有 `site.read` 权限的角色可读；仅 admin 可改（editor 403）；非法字段 422；修改不立即影响线上，随下一次发布批次生效（A-12）。
- 证据形式：API 响应 + 修改前后发布快照对比。

### AT-CRUD-02 导航维护

- 追踪链：F-003 → WF-003 → CMP-004 → API-006/007 → AC-028
- 层级：组件
- 前置数据：admin 账号；两级导航数据
- 步骤：读取导航；保存两级结构（子项 ≤30）；提交第三级、超过 30 个子项、`javascript:` URL、外部非 https URL；editor 尝试保存。
- 预期结果：结构合法时保存成功；超限/非法 URL 422；非 admin 403；修改随下一次发布批次生效。
- 证据形式：API 响应 + 导航快照。

### AT-CRUD-03 频道 CRUD

- 追踪链：F-004 → WF-004 → CMP-005 → API-008~013 → AC-030，部分由 AC-009 覆盖
- 层级：组件
- 前置数据：一级/二级频道夹具
- 步骤：创建、读取、列表、更新、删除空频道；删除非空频道；禁用频道；调整排序。
- 预期结果：CRUD 成功路径符合契约；删除非空 409；禁用频道不出现在公开端；排序稳定。
- 证据形式：API 响应 + 频道树快照。

### AT-CRUD-04 页面 CRUD

- 追踪链：F-005 → WF-005 → CMP-006 → API-014~018 → AC-031，部分由 AC-010/AC-011/AC-024 覆盖
- 层级：组件
- 前置数据：页面夹具；author1/editor 账号
- 步骤：创建草稿；读取详情与列表；更新元数据；保存区块；删除草稿；删除已发布页面。
- 预期结果：成功路径符合契约；作者仅能操作本人草稿；已发布页面删除 409；列表分页与过滤正确。
- 证据形式：API 响应 + revision 快照。

### AT-CRUD-05 文章 CRUD

- 追踪链：F-006 → WF-006 → CMP-009 → API-025~029 → AC-031，部分由 AC-004/AC-010/AC-011/AC-024 覆盖
- 层级：组件
- 前置数据：文章夹具；作者、编辑账号
- 步骤：创建文章（含标签、封面）；更新标题/摘要/正文；列表过滤；删除草稿；提交空摘要（由正文前 160 字生成）；关联超过 30 个标签。
- 预期结果：成功路径符合契约；摘要自动生成规则生效；标签上限 422；作者仅能操作本人草稿；已发布文章删除 409。
- 证据形式：API 响应 + 文章快照。

### AT-CRUD-06 标签 CRUD

- 追踪链：F-006 → WF-006 → CMP-010 → API-035~038 → AC-029，slug 部分由 AC-010 覆盖
- 层级：组件
- 前置数据：文章与标签关联夹具
- 步骤：创建/列表/更新/删除标签；重复名称与 slug；删除已关联标签。
- 预期结果：CRUD 成功路径符合契约；重复 409；删除标签解除文章关联但保留文章；权限仅 editor/admin 可管理。
- 证据形式：API 响应 + 关联表快照。

### AT-CRUD-07 媒体读取、更新与删除

- 追踪链：F-007 → WF-007 → CMP-011 → API-039/041~043 → AC-031，上传安全由 AC-005 覆盖
- 层级：组件
- 前置数据：已上传媒体；被文章引用媒体；未引用媒体
- 步骤：列表与详情读取；更新 `alt_text`；删除未引用媒体；删除被引用媒体。
- 预期结果：读取成功；`alt_text` 更新成功；未引用媒体 204；被引用媒体 409。
- 证据形式：API 响应 + 引用关系快照。

### AT-BLOCK-01 未知区块与废弃版本的降级渲染

- 追踪链：F-005 → WF-014（渲染侧关联 WF-013） → CMP-007/CMP-019 → API-052 → AC-008（保存侧）、AC-033（渲染侧）
- 层级：组件 + E2E
- 前置数据：已发布页面包含——正常区块、`deprecated=true` 但已存内容引用的版本、当前注册表不存在的 `type`（模拟回滚或旧数据导入）
- 步骤：请求公开页面；检查 HTML、日志与响应状态。
- 预期结果：页面返回 200；`deprecated` 版本正常渲染；未知区块按约定降级（建议：跳过该区块并输出占位注释，记录 warning，不返回 500，其余区块正常）；保存侧未知类型仍按 AC-008 返回 422。
- 证据形式：页面 HTML 快照 + 日志断言。
- 备注：公开端未知区块的降级行为已由 spec 11.5 AC-033 固化：跳过并记录 warning、页面仍 200。

### AT-PUB-01 公开端不泄露草稿与下线内容

- 追踪链：F-012 → WF-013 → CMP-019 → API-050~054 → AC-016（下线部分）、AC-032（草稿与未发布部分）
- 层级：组件
- 前置数据：同 slug 的草稿/已发布/下线内容；不存在 slug
- 步骤：公开端分别请求 page/article 详情与列表。
- 预期结果：草稿、下线、不存在均 404；响应不包含草稿标题、正文或媒体信息；公开端响应可缓存且只读。
- 证据形式：HTTP 响应快照 + 缓存头断言。

### AT-E2E-01 内容全生命周期

- 追踪链：F-004~F-011 → WF-004/WF-005/WF-006/WF-008/WF-010/WF-011/WF-012 → SM-001/SM-002 → CMP-005/006/009/013/015/016 → API-009/015/020/021/047/023/049 → AC-012/AC-014/AC-016/AC-017
- 层级：E2E
- 前置数据：站点、频道、账号夹具
- 步骤：
  1. 创建频道、页面、文章并保存区块/正文。
  2. 作者提交审核，审核员通过，编辑创建发布批次。
  3. 访问公开页面确认 200 与新内容。
  4. 编辑已发布内容（回到 draft），确认公开端仍服务旧快照。
  5. 再次提交/通过/发布，确认公开端更新。
  6. 下线内容，确认公开端 404 与 sitemap 移除。
  7. 回滚到上一成功批次，确认公开端恢复。
- 预期结果：每一步状态、公开端内容与批次记录符合规格 SM-001/SM-002；线上内容只在发布成功后切换。
- 证据形式：E2E 执行记录（请求/响应 + 页面快照 + 批次与校验和）。

### AT-FE-01 区块编辑器按 schema 渲染（M2）

- 追踪链：F-005 → WF-014 → CMP-007 → API-044/045 → AC-008（前端侧）
- 层级：组件（Vue Test Utils / Playwright component）
- 前置数据：区块 schema 注册表 API 返回的 schema
- 步骤：挂载编辑器；按 schema 渲染表单；切换区块类型与版本。
- 预期结果：表单字段与 JSON Schema 一致；必填校验与 `additionalProperties:false` 一致；未知类型显示占位而非崩溃。
- 证据形式：组件测试报告 + 截图/Playwright trace。

### AT-FE-02 未保存修改与区块操作交互（M2）

- 追踪链：F-005 → WF-005 → CMP-006/CMP-007 → API-019 → AC-011（前端侧）
- 层级：组件
- 前置数据：页面编辑器夹具
- 步骤：新增、排序、删除区块；修改后不保存离开；保存后重新加载。
- 预期结果：区块顺序与 `id` 稳定；未保存离开有提示；保存后重新加载与提交数据一致。
- 证据形式：组件测试报告 + 截图/Playwright trace。

## 7. 追踪链映射示例

示例一（审核流转）：

```text
F-008 内容审核流转
→ WF-008 内容提交审核与审批
→ SM-001 内容状态机（pending_review → approved）
→ CMP-013 内容状态流转引擎
→ API-021 POST /api/v1/pages/{page_id}/approve
→ AC-012 内容状态流转合法性与审核隔离
→ AT-WF-01（组件测试：backend/tests/test_state_machine.py::test_approve_requires_reviewer）
```

示例二（区块装配）：

```text
F-005 页面与区块装配
→ WF-005 页面区块编辑与保存 / WF-014 区块 schema 读取与保存校验
→ SM-001（保存与发布状态）
→ CMP-006 页面聚合与区块装配 / CMP-007 区块注册表与 schema 校验
→ API-019 PUT /api/v1/pages/{page_id}/blocks
→ AC-008 区块协议校验
→ AT-PAGE-02（单元测试：backend/tests/test_block_schema.py::test_unknown_block_type_rejected）
```

实现要求：每条 AC 完成后，把真实测试 node id 写回 `docs/traceability.json` 的 `tests` 字段；M0 已覆盖的 AC-022/AC-023/AC-025/AC-027/AC-034 已按此格式登记。

## 8. 与安全 AC 的交叉引用

`docs/security-ac.md` 为安全专项验收文档，已在 M0 合并。本计划中的安全相关用例如下，执行时以两边更严格的要求为准；若出现冲突，以 `docs/spec.md` 与 `docs/traceability.json` 为准并登记差异。

| 本文件用例 | 安全主题 | 安全 AC 文档对应项 |
| --- | --- | --- |
| AC-001、AC-002 | 认证、RBAC、所有权校验 | AC-SEC-01~03（第 1 章） |
| AC-003 | 租户/站点隔离 | AC-SEC-06~08（第 2 章） |
| AC-004 | 富文本 XSS 白名单 | AC-SEC-09~11（第 3 章） |
| AC-005 | 上传类型、大小、文件名与图片解码安全 | AC-SEC-12~14（第 4 章） |
| AC-006 | CSRF | AC-SEC-15（5.1） |
| AC-007 | 密码哈希、登录枚举防护、限速、Cookie 属性 | AC-SEC-04、AC-SEC-05、AC-SEC-16（第 1 章、5.1） |

本文件不修改 `docs/security-ac.md`，也不重复定义安全阈值；交叉引用已按 `docs/security-ac.md` 第 6 章映射回填。

## 9. 里程碑与执行顺序

| 里程碑 | 覆盖 AC / 用例 | 说明 |
| --- | --- | --- |
| M0 | AC-022、AC-023、AC-025、AC-027、AC-034 | 已覆盖（测试或 CI 门禁）；契约锁、追踪链、错误格式、健康探针、覆盖率门禁与生产安全默认值 |
| M1 | AC-001、AC-002、AC-003、AC-006、AC-007、AC-009、AC-010、AC-026、AC-028、AC-030、AC-031（部分）；AT-CRUD-01~03 | 认证/RBAC、站点配置与导航、频道与基础 CRUD、P0 安全 AC、分页 |
| M2 | AC-004、AC-005、AC-008、AC-011、AC-012、AC-024、AC-029、AC-031（剩余）；AT-CRUD-04~07、AT-FE-01、AT-FE-02 | 管理端前端、区块编辑器、审核流转、标签与媒体 CRUD |
| M3 | AC-013 ~ AC-021、AC-032、AC-033；AT-BLOCK-01、AT-PUB-01、AT-E2E-01 | 预览、发布/下线/回滚、SEO、sitemap/robots/301、JSON-LD、公开可见性 |
| M4 | 非功能项 | 性能、备份、可观测性、限速与上线检查（不在 AC 列表内，参照规格第 12 章） |

执行顺序：单元 → 契约 → 组件 → E2E；同一 AC 的多层用例共享夹具，E2E 只跑关键链路，避免重复覆盖。

## 10. 假设与未决项（GAP）

| 编号 | 事项 | 影响 | 建议 |
| --- | --- | --- | --- |
| GAP-01 | 公开端对「未知区块类型」的降级行为未在规格中定义；规格只定义保存侧 422 与 `deprecated` 版本可渲染 | AT-BLOCK-01 无法给出确定的预期结果 | 已解决：spec 11.5 AC-033 已定义未知区块跳过并告警、页面仍 200；AT-BLOCK-01 按 AC-033 执行 |
| GAP-02 | 站点配置、导航、标签 CRUD、频道排序/删除、基础 CRUD 成功路径没有独立 AC | 这些 MVP 范围只能由补充用例覆盖，追踪链缺少 AC 环节 | 已解决：spec 11.5 已定义 AC-028~AC-031；本文件已补对应 AC 用例并更新补充用例追踪链 |
| GAP-03 | 损坏图片、超尺寸图片的拒绝状态码未在规格中固定（413/415/422 均可解释） | AC-005 断言需选择具体状态码 | 建议统一为 422 `VALIDATION_ERROR`，超限文件仍用 413 |
| GAP-04 | 部分 AC 验证文字与规格不完全一致：AC-018 未提 title 70 字符/description 300 字符截断；AC-019 未提 `/admin/` 与 Sitemap 行；AC-014 未提 24 小时幂等窗口 | 验收可能遗漏规格要求 | 已解决：AC-014/AC-018/AC-019 的验证步骤已包含对应规格要求 |
| GAP-05 | 站点隔离用例需要第二个站点，但 MVP 无站点管理 API | 测试夹具需直接写库创建 `site_b` | 确认测试夹具写库可接受；仅限测试环境 |
| GAP-06 | M0 CI 不含 MySQL 8（A-09 测试不依赖真实 MySQL），而组件/E2E 用例需要真实库 | M1 起需要新增集成测试 CI job（Docker MySQL + Alembic 迁移） | 已解决：`mysql-migrations` job 已执行 upgrade → downgrade base → upgrade → check 往返与单一 head 校验 |
| GAP-07 | 预览 TTL 30 分钟需要可注入时钟或可配置 TTL | AC-013 才能稳定测试过期 | 实现时提供夹具可注入时钟或测试配置覆盖 |
| GAP-08 | `docs/security-ac.md` 尚未合并 | 第 8 章交叉引用暂时无法回填 | 已解决：security-ac.md 已合并；第 8 章交叉引用已按 AC-SEC 章节回填 |

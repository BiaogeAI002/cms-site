# cms-site 安全验收标准（AC-SEC）

- 文档版本：M0（安全验收）
- 适用范围：单站点企业官网 CMS（数据模型预留 `site_id`）
- 技术基线：FastAPI + SQLAlchemy + MySQL 8.0 / Alembic；Vue 3 + TypeScript + Vite；SSG 静态发布；首版禁用自定义 HTML/JS
- 关联文档：`docs/spec.md` 第 4、9、10、11 章；`contracts/openapi.yaml`
- 文档地位：本文件是 `docs/spec.md` 第 9 章安全规范的测试化展开。与 spec 冲突时以 spec 为准，并同步修订两处；本文件只追加、不删除已生效的编号。

## 0. 使用说明

### 0.1 优先级

| 优先级 | 含义 | 门禁 |
| --- | --- | --- |
| P0 | 上线阻断 | 未通过不得进入发布候选，对应功能不得标记完成。 |
| P1 | 上线前完成 | 允许随里程碑分批合入，但 M5 安全验收前必须全部关闭。 |

### 0.2 验证方式

| 代号 | 含义 | 典型落点 |
| --- | --- | --- |
| 契约测试 | 读取 `contracts/openapi.yaml`，遍历操作断言声明与运行时一致 | `scripts/check_contract.py`、pytest |
| 集成测试 | TestClient + 测试数据库，覆盖接口真实行为 | `backend/tests/` |
| 组件测试 | Vue 组件渲染与交互（M2 起） | `web/` 下组件测试 |
| E2E | 浏览器关键流程（M3 起） | 发布、预览、越权路径 |
| 手工审查 | 代码、配置、部署检查，需记录检查人与结论 | PR 检查清单、安全验收记录 |

### 0.3 证据形式

- 测试证据：pytest 节点 ID（`文件::测试名`）与 CI 运行链接，能追溯到具体断言。
- 审查证据：PR 评论或安全验收记录，注明检查人、日期、结论与遗留项。
- 所有 `covered` 的验收标准必须在 `docs/traceability.json` 绑定真实存在的测试文件；未实现的标 `planned`，不得提前标 `covered`。
- 安全证据不得包含真实密钥、会话令牌、CSRF 令牌、用户密码或完整上传内容。

## 1. P0 上线阻断：认证与 RBAC

### AC-SEC-01 管理端默认拒绝

- **威胁场景**：未持有有效会话的攻击者直接调用 `/api/v1/*` 管理端接口；若不同接口返回 401/403/404 的差异，可用于枚举资源与权限。
- **强制要求**：
  1. 契约中 `x-required-permission != public` 的操作，运行时必须校验 `cms_session`，缺失、过期或无效统一返回 401 `UNAUTHENTICATED`。
  2. 未认证响应必须符合统一错误格式，不得返回资源是否存在、所属站点等附加信息。
  3. 公开操作仅限 `/public/v1/*`、`/healthz` 与登录接口，集合与契约 `security: []` 完全一致。
- **实现约束**：认证以路由级依赖默认挂载，公开路由采用显式 allowlist；禁止在各处理器内手动判断“是否登录”。新增路由默认受保护，而不是默认公开。
- **验证方法**：契约测试（遍历所有非 public 操作，无 Cookie 请求断言 401）；集成测试（登录前访问管理端）；手工审查路由注册与依赖图。
- **证据形式**：`backend/tests/security/test_authn.py::test_management_endpoints_require_session` 等节点 + CI 运行链接；路由审查记录。

### AC-SEC-02 权限矩阵服务端强制

- **威胁场景**：作者调用发布接口、审核员修改内容、编辑修改站点配置等越权操作；前端隐藏按钮被绕过。
- **强制要求**：
  1. 四角色（admin/editor/author/reviewer）权限矩阵在服务端强制生效，路由依赖与服务层双重校验。
  2. 越权返回 403 `FORBIDDEN`，`details.required_permission` 给出缺失权限，`details.reason=MISSING_PERMISSION`。
  3. 前端菜单隐藏、按钮禁用不得作为权限控制手段。
- **实现约束**：权限声明以契约 `x-required-permission` 为唯一事实来源；统一权限守卫读取声明；服务层对所有权、状态前置条件再做一次校验。
- **验证方法**：参数化集成测试覆盖“角色 × 受保护操作”矩阵（至少包含全部写操作与敏感读操作）；契约测试校验权限取值属于 spec 4.2 集合；手工审查守卫注册。
- **证据形式**：`backend/tests/security/test_rbac.py` 参数化结果 + CI 链接；权限守卫代码审查记录。

### AC-SEC-03 所有权与职责分离

- **威胁场景**：作者读取或修改他人草稿；作者提交后自行审批；审核员审批自己参与的内容。
- **强制要求**：
  1. 作者只能读取、编辑、删除本人草稿；提交审核仅限本人。
  2. 内容创建者/提交者不得审批自己的内容，违规返回 403 `FORBIDDEN`，`details.reason=SELF_REVIEW_FORBIDDEN`。
  3. 所有权校验失败返回 403 `FORBIDDEN`，`details.reason=OWNERSHIP_REQUIRED`；不得回显内容标题等敏感字段。
- **实现约束**：所有权与状态前置条件在服务层校验，仓储查询附带 `author_id` 条件；状态机迁移前校验角色与所有权，不能只依赖路由权限。
- **验证方法**：集成测试（他人草稿读写、自审、跨角色审批）；状态机参数化测试；手工审查状态迁移守卫。
- **证据形式**：pytest 节点 + `docs/traceability.json` 中 AC-012 的测试绑定；审查记录。
- **M5 实现证据**：`backend/tests/test_review_workflow.py` 中创建者、最后编辑者和最后提交者自审均返回 `SELF_REVIEW_FORBIDDEN`。

### AC-SEC-04 会话安全

- **威胁场景**：会话劫持、XSS 读取 Cookie、会话固定、登出后令牌重放。
- **强制要求**：
  1. `cms_session` Cookie 必须 `HttpOnly`、`SameSite=Lax`（或更严格），生产环境必须 `Secure`。
  2. 默认 8 小时过期；登录成功时轮换会话标识；登出、改密后当前会话立即失效。
  3. Cookie 中不得存放密码、角色以外的敏感明文；会话令牌不得出现在 URL、日志或错误响应中。
- **实现约束**：会话存储与 Cookie 属性由服务端统一设置；Cookie 属性来自配置并在生产启动时强制校验（见 AC-SEC-23）；会话标识使用密码学随机值。
- **验证方法**：集成测试断言 Set-Cookie 属性、过期后 401、登出后重放 401；手工审查会话实现与日志输出。
- **证据形式**：`backend/tests/security/test_session.py` 节点 + 部署配置检查记录。

### AC-SEC-05 密码与登录防护

- **威胁场景**：弱哈希离线破解、密码爆破、账号枚举、时序侧信道推断账号存在性。
- **强制要求**：
  1. 密码使用 Argon2id 哈希（参数采用 OWASP 推荐基线）；环境不支持时回退 bcrypt cost ≥ 12；禁止 MD5/SHA1/明文。
  2. 密码长度 8–128；登录失败统一返回 401，不区分“账号不存在/密码错误”；响应耗时保持近似。
  3. 同一 IP 与账号组合 5 次/分钟，超限返回 429 `RATE_LIMITED`；持续失败触发指数退避。
  4. 日志中不得出现密码、哈希值或完整登录请求体。
- **实现约束**：哈希参数固定在代码中并记录版本；限速在认证依赖或中间件统一实现；登录错误消息使用固定文案。
- **验证方法**：集成测试（不存在账号与错误密码响应一致、429 触发、响应头与响应体无密码回显）；手工审查哈希参数与日志语句。
- **证据形式**：`backend/tests/security/test_login.py` 节点 + 脱敏日志抽样。

## 2. P0 上线阻断：站点（tenant）隔离

### AC-SEC-06 模型与仓储强制 `site_id`

- **威胁场景**：查询遗漏 `site_id` 条件导致跨站数据泄漏；唯一约束不含 `site_id` 导致不同站点数据冲突或覆盖。
- **强制要求**：
  1. 所有业务表包含非空 `site_id`（外键/索引）；站点、频道、页面、文章、标签、媒体、发布批次、审计日志均不得例外。
  2. 仓储层所有读写必须带 `site_id` 条件；不得存在无站点条件的业务查询。
  3. 唯一约束必须包含 `site_id`（如 slug、频道路径、标签名）；首版单站点也不得省略。
- **实现约束**：统一仓储基类注入当前站点上下文；禁止在路由层直接拼接 SQL；迁移脚本包含约束；代码评审将缺少 `site_id` 的查询列为 P0 阻断项。
- **验证方法**：仓储层单元测试（构造无站点条件查询应被拒绝或抛错）；集成测试；迁移脚本审查；手工代码审查。
- **证据形式**：`backend/tests/security/test_repository_site_scope.py` 节点 + 迁移文件审查记录 + PR 评审记录。

### AC-SEC-07 跨站点访问统一 404

- **威胁场景**：通过遍历 UUID 读取、修改或删除其他站点资源；通过错误码差异判断资源是否存在。
- **强制要求**：
  1. 跨站点资源的读取、修改、删除统一返回 404 `NOT_FOUND`，与“资源不存在”不可区分。
  2. 列表、搜索、公开端、媒体与发布相关接口不得泄漏其他站点数据。
  3. 响应中不得包含其他站点对象的任何字段。
- **实现约束**：服务层先按当前站点取对象，再判断所有权；不得先按 ID 全局取对象后回显“无权限”；404 文案固定。
- **验证方法**：集成测试使用双站点种子数据（即使首版单站点，测试数据必须造两个 `site_id`）；手工审查查询条件。
- **证据形式**：pytest 节点 + 测试数据构造说明 + 查询审查记录。

### AC-SEC-08 站点上下文不可由客户端覆盖

- **威胁场景**：客户端传入 `site_id`、`Host` 或参数覆盖当前站点；公开端返回草稿或未发布内容。
- **强制要求**：
  1. 当前站点由部署配置或服务端域名解析决定；请求体、查询参数、请求头中的站点标识一律不得覆盖。
  2. 公开端只返回当前站点、已发布状态的内容；草稿、待审、已下线内容不可通过公开端读取。
  3. 管理端列表默认限定当前站点，跨站查询无入口。
- **实现约束**：站点上下文以依赖注入方式进入服务层；公开端查询固定 `status=published`；契约中不提供站点切换参数。
- **验证方法**：集成测试传入伪造 `site_id` 无效；公开端草稿不可见；契约审查确认无站点切换参数。
- **证据形式**：pytest 节点 + 契约审查记录。

## 3. P0 上线阻断：富文本 XSS

### AC-SEC-09 入库白名单清洗

- **威胁场景**：编辑或作者在文章正文提交 `<script>`、事件属性、危险 URL，内容发布后在公开站点执行，窃取会话或篡改页面。
- **强制要求**：
  1. 服务端在写入前按白名单清洗正文（允许标签与属性以 spec 9.3 为准）。
  2. 一律移除 `script`、`style`、`iframe`、`object`、`embed`、`form`、`input`、`link`、`meta`、所有 `on*` 事件属性、`style` 属性、`javascript:` 与 `data:` URL。
  3. 清洗失败（解析异常、超长、无法满足白名单）返回 422 拒绝保存，不得静默保存原文。
  4. 清洗库版本锁定，升级需回归全部载荷用例。
- **实现约束**：后端单一清洗模块（如 nh3/bleach），禁止各端点自行实现；清洗结果再通过内容 schema 校验后写入 `body_html`；正文最大 200,000 字符。
- **验证方法**：单元测试覆盖恶意载荷表（脚本、事件、编码、畸形标签、大小写混写）；集成测试保存后读取无危险节点；手工审查清洗配置。
- **证据形式**：`backend/tests/security/test_richtext.py` 节点；清洗库版本与载荷清单；审查记录。

### AC-SEC-10 渲染与输出防线

- **威胁场景**：清洗绕过（双重编码、畸形标签）；前端使用 `v-html` 渲染未净化字段；预览页与公开页渲染路径不一致导致预览绕过。
- **强制要求**：
  1. 读取返回前对 `body_html` 再做一次防御性校验，发现危险节点拒绝返回并告警。
  2. 前端禁止使用 `v-html` 渲染未经服务端清洗的字段；所有富文本渲染点必须可审计。
  3. 预览页与公开页使用同一份清洗结果与同一渲染组件。
- **实现约束**：API 序列化层统一校验；Vue 端仅对已净化字段使用受控渲染；预览渲染层复用公开端组件；CSP 作为纵深（见 AC-SEC-19）。
- **验证方法**：单元测试（编码/畸形载荷）；组件测试审查 `v-html` 使用点；nightly E2E 验证 built site 响应 CSP 且无执行型 inline script；手工审查前端渲染点。
- **证据形式**：pytest 节点 + 前端组件测试 + `web/tests/e2e/lifecycle.spec.ts` 的 CSP/inline-script 断言与 trace + 渲染点审查清单。

### AC-SEC-11 链接、图片与表格属性白名单

- **威胁场景**：`javascript:` 链接、外链 tabnabbing、图片加载外部追踪资源或混合内容、表格属性注入。
- **强制要求**：
  1. `a` 标签 `href` 仅允许 `http/https/mailto` 与站内相对路径；外链自动补 `rel="noopener noreferrer"`。
  2. `img` 的 `src` 仅允许站内媒体路径与 `https://`；禁止 `data:` 与 `javascript:`。
  3. 表格仅允许 `colspan`、`rowspan`；其他属性移除。
- **实现约束**：URL 解析后校验协议，不依赖字符串前缀判断；白名单与 spec 9.3 保持一致，修改时同步两处。
- **验证方法**：单元测试覆盖 `javascript:`、`data:`、大小写与空白混入、协议相对地址；手工审查清洗器。
- **证据形式**：载荷测试节点 + 清洗器审查记录。

## 4. P0 上线阻断：文件上传

### AC-SEC-12 magic number 真实类型校验

- **威胁场景**：上传伪装成图片的 HTML/SVG/可执行文件，通过同域访问获得脚本执行或钓鱼能力；伪造 `Content-Type` 与扩展名绕过检查。
- **强制要求**：
  1. 依据文件头 magic number 判定真实类型；扩展名与 `Content-Type` 只作提示，不参与信任决策。
  2. 仅允许 JPEG、PNG、WebP、GIF、PDF；禁止 SVG、HTML、可执行文件与压缩包。
  3. 类型不符返回 415 `UNSUPPORTED_MEDIA_TYPE`，拒绝时不得留下临时文件。
- **实现约束**：校验在写入存储前完成；文件头读取使用受控库或固定签名表；允许类型集合集中配置。
- **验证方法**：集成测试上传伪装样本（改扩展名、改 Content-Type、SVG 内容）；单元测试签名表；手工审查校验顺序。
- **证据形式**：`backend/tests/security/test_upload.py` 节点 + 无害伪装样本清单 + 审查记录。

### AC-SEC-13 大小、文件名与存储路径

- **威胁场景**：超大文件耗尽磁盘或内存；路径穿越覆盖存储目录外文件；恶意文件名造成注入或覆盖。
- **强制要求**：
  1. 默认上限 10 MiB（可配置），超限返回 413 `PAYLOAD_TOO_LARGE`。
  2. 原始文件名仅用于展示；存储键随机生成（UUID/哈希 + 受控扩展名）。
  3. 拒绝包含 `..`、`/`、`\`、控制字符的文件名；存储目录与 Web 根分离。
- **实现约束**：上传流式读取并累计大小，超限立即中断；路径拼接前规范化并校验仍在存储根内；展示文件名输出时转义。
- **验证方法**：集成测试超限、恶意文件名、路径穿越；手工审查存储代码与目录权限。
- **证据形式**：pytest 节点 + 存储目录审查记录。

### AC-SEC-14 解码、交付头与存储隔离

- **威胁场景**：解码炸弹或超大像素耗尽资源；PDF/HTML 同域直接渲染导致 XSS/钓鱼；浏览器 MIME 嗅探执行上传内容。
- **强制要求**：
  1. 图片解码失败、尺寸超过 12,000 px 或像素总量超过 50 MP 时拒绝。
  2. PDF 使用 `Content-Disposition: attachment` 提供；媒体响应带 `X-Content-Type-Options: nosniff`。
  3. 媒体通过独立域名或独立路径提供，不与管理端同域执行脚本；禁止 SVG/HTML 同域直出。
- **实现约束**：解码使用受控库并先读尺寸再解码；响应头在媒体路由或反向代理统一注入；存储与 Web 根分离。
- **验证方法**：集成测试响应头；解码限制单元测试；nightly E2E 上传 PDF 并从独立媒体端口断言 `attachment`、`nosniff` 与媒体域隔离；手工审查部署域名与反向代理配置。
- **证据形式**：pytest 节点 + `web/tests/e2e/lifecycle.spec.ts` 媒体响应头断言 + 部署配置检查记录。

## 5. P1 加固项

### 5.1 CSRF 与请求边界

#### AC-SEC-15 CSRF 防护

- **威胁场景**：跨站伪造管理端写请求（创建内容、发布、删除媒体）；登录 CSRF 强制受害者登录攻击者账号。
- **强制要求**：
  1. 所有管理端写操作（登录除外）必须携带 `X-CSRF-Token`；缺失或不匹配返回 403 `FORBIDDEN`，`details.reason=CSRF_INVALID`。
  2. 令牌与会话绑定，登录时轮换，随机强度不低于 128 bit；不得通过 GET 执行写操作。
  3. `SameSite=Lax` 作为纵深；登录端点校验 `Origin/Referer`，防登录 CSRF。
- **实现约束**：CSRF 校验在统一依赖或中间件实现；契约声明 `X-CSRF-Token` 头（M0 已由契约检查强制）；令牌不写入日志与 URL。
- **验证方法**：集成测试矩阵（缺令牌、错令牌、其他会话令牌、正确令牌）；E2E 跨站伪造；手工审查。
- **证据形式**：`backend/tests/security/test_csrf.py` 节点 + CI 契约检查日志 + 审查记录。

#### AC-SEC-16 限流与请求边界

- **威胁场景**：登录爆破、上传/发布接口滥用、超大请求体或超深分页耗尽资源。
- **强制要求**：
  1. 登录 5 次/分钟（IP + 账号）；上传、发布、预览创建接口限速；超限 429 `RATE_LIMITED`。
  2. 请求体大小、分页 `page_size ≤ 100`、区块数 ≤ 200、标签数 ≤ 30 等边界与契约一致，越界返回 422/413。
  3. 多实例部署时限速状态必须共享，不得退化为单实例内存限速。
- **实现约束**：限速通过 `shared_rate_limits` 数据库原子计数实现；公开、预览、上传、发布与预览创建使用同一共享实现，边界值同时写入 Pydantic schema 与契约。
- **验证方法**：集成测试触发 429 与各边界；契约数值审查；手工审查限速存储。
- **证据形式**：pytest 节点 + 契约数值审查记录 + 部署配置审查。

### 5.2 审计日志

#### AC-SEC-17 审计字段与事件覆盖

- **威胁场景**：安全事件不可追溯，权限拒绝、内容状态迁移、发布与回滚无法定责。
- **强制要求**：审计记录至少包含：事件类型、操作者 `user_id`/角色、`site_id`、资源类型/ID、动作、前后状态摘要（去敏）、`request_id`、IP、User-Agent、UTC 时间。事件至少覆盖：登录成功/失败、权限拒绝、内容状态迁移、发布/下线/回滚、媒体删除；未来增加角色/权限管理时同样覆盖。
- **实现约束**：审计写入通过 outbox 或同事务保证最终落库；审计失败不得静默，需告警；字段结构化（JSON），便于查询与导出。
- **验证方法**：集成测试触发事件并查询审计记录；手工审查事件覆盖清单。
- **证据形式**：脱敏审计样例 + pytest 节点 + 事件覆盖审查记录。
- **M5 实现证据**：`backend/app/audit.py` 统一写入 `actor_role/client_ip/user_agent/request_id`；公开读取、权限拒绝、预览签发与访问均有集成测试。

#### AC-SEC-18 保留、完整性与去敏

- **威胁场景**：日志泄露密码、令牌或正文；审计记录被篡改；超期保留违反合规要求。
- **强制要求**：
  1. 审计日志保留 180 天；只追加，应用账号无更新/删除权限。
  2. 不记录密码、密码哈希、会话令牌、CSRF 令牌、富文本正文全文与完整上传内容。
  3. 导出与查询需要相应权限；时间统一 UTC。
- **实现约束**：审计表只授予 INSERT/SELECT；保留策略定时清理；序列化层统一脱敏，禁止各调用点自行拼接敏感字段。
- **验证方法**：单元/集成测试断言敏感字段不出现在审计记录；手工审查数据库权限与清理任务；测试清理策略。
- **证据形式**：pytest 节点 + 数据库权限审查记录 + 清理任务测试记录。
- **M5 实现证据**：`scripts/purge_audit_logs.py` 使用 `CMS_AUDIT_RETENTION_DAYS`（下限 180），`scripts/audit_grants.sql` 提供应用账号只读/追加授权模板。

### 5.3 浏览器与响应头

#### AC-SEC-19 CSP 与安全响应头

- **威胁场景**：XSS 纵深不足、点击劫持、MIME 嗅探、混合内容、Referer 泄漏。
- **强制要求**：
  1. 生产环境仅 HTTPS 并启用 HSTS；管理端与公开端均配置 CSP：`default-src 'self'`，`script-src` 不含 `unsafe-inline`（首版无自定义 JS），`frame-ancestors 'none'`，`img-src` 仅当前站点与媒体域，`connect-src` 仅 API 域。
  2. 页面/静态响应的 `Referrer-Policy` 为 `strict-origin-when-cross-origin`；响应头至少包含 `X-Content-Type-Options: nosniff`、该 Referrer 策略、最小化 `Permissions-Policy`。
  3. `/public/v1` 与 `/preview` 的响应必须使用更严格的 `Referrer-Policy: no-referrer`，不得放宽为 `strict-origin-when-cross-origin` 或省略；`/public/v1` 的该头由后端中间件/应用响应保证（PR #40），反向代理/CDN 不得覆盖。
  4. 管理端响应 `Cache-Control: no-store`。
  5. 管理端 CSP 的 `img-src` 允许 `data:`/`blob:` 作为**本地媒体预览例外**：`blob:` 用于媒体库、选图弹窗与文章封面在 mock 上传后展示当前会话缩略图（`URL.createObjectURL`）；`data:` 为同类本地预览例外。该例外只允许出现在管理端 `img-src`，不得出现在 `script-src`/`connect-src` 等其他指令；除例外外仅允许 `'self'` 与显式配置的媒体域（`CMS_ADMIN_MEDIA_ORIGIN`），禁止 `https:`、`*` 或域名通配。M4 接入服务端媒体地址后必须评估移除 `data:`/`blob:`，移除前重新安全复核。
- **实现约束**：响应头由后端中间件或反向代理/CDN 统一注入，但必须按路径区分：页面/静态用 `strict-origin-when-cross-origin`，`/public/v1` 与 `/preview` 用 `no-referrer`；SSG 静态托管同样配置；CSP 可先 Report-Only 短窗口收集，再切强制。PR #7 未实现运行时 CSP 响应头；CSP/安全响应头仍属 M4 实施项，落地位置为部署层（Nginx/CDN）或后端中间件。管理端 CSP 以 `web/admin/src/security-headers.ts::ADMIN_CONTENT_SECURITY_POLICY` 为单一来源，构建期 meta 与 `_headers`/Nginx 片段逐字一致；部署模板必须同步 `CMS_ADMIN_MEDIA_ORIGIN` 与本地预览例外。
- **验证方法**：集成测试断言页面/静态为 `strict-origin-when-cross-origin`、`/public/v1` 与 `/preview` 为 `no-referrer`，并验证反向代理/CDN 未覆盖该头；测试断言 `data:`/`blob:` 只出现在 `img-src` 且各出现一次，`img-src` 不含 `https:` 通配、`*` 或域名通配；meta、`_headers` 与 Nginx 示例逐字一致；E2E 浏览器检查无 CSP 违规；手工审查部署配置。
- **证据形式**：响应头测试节点（含 `/public/v1` 与 `/preview` 的 `no-referrer` 断言）+ `web/admin/src/security-headers.test.ts` 节点 + 部署配置审查记录 + CSP 报告样例。

#### AC-SEC-20 管理面收敛

- **威胁场景**：生产暴露交互式文档或调试信息；错误响应泄露堆栈、SQL 或客户端输入；管理端响应被缓存。
- **强制要求**：
  1. 生产环境关闭 `/docs`、`/redoc` 与 DEBUG。
  2. 500 响应不包含堆栈、SQL、内部路径（与 AC-022 一致）；`ApiError.details` 只允许白名单字段，不得透传客户端输入。
  3. 管理端响应 `Cache-Control: no-store`；日志不记录密码、令牌与完整请求体。
- **实现约束**：由 `is_production` 配置控制文档与调试开关；错误 details 在统一异常处理层过滤；部署检查清单包含该项。
- **验证方法**：以 prod 配置启动的集成测试断言 `/docs` 404、500 无内部细节；手工审查部署配置与错误处理。
- **证据形式**：pytest 节点 + 部署检查表 + 错误处理审查记录。

### 5.4 依赖与供应链

#### AC-SEC-21 CI 安全扫描

- **威胁场景**：已知漏洞依赖、注入类代码缺陷、密钥误提交进入主干。
- **强制要求**：
  1. CI 增加依赖漏洞扫描（pip-audit 或 osv-scanner；M2 起增加 npm/pnpm audit）、SAST（bandit 或 semgrep）、密钥扫描（gitleaks）。
  2. 高危结果（CVSS ≥ 7 或工具 high 级）阻断合并；豁免需记录理由、责任人与到期日。
  3. 扫描结果作为 CI 证据存档，不得只在本地运行。
- **实现约束**：在 `.github/workflows/ci.yml` 新增独立 job，失败即使 PR 变红；扫描范围包含依赖锁文件与 `backend/app`；工具版本固定。Gitleaks、pip-audit/OSV 与 Bandit 已由 `secret_scan`、`dependency_audit`、`sast` 落地，并全部纳入 `ci-gate`。
- **验证方法**：用一个故意引入测试密钥/已知漏洞依赖的分支演练，确认 CI 拦截；手工审查 CI 配置。
- **证据形式**：CI 运行链接 + 演练分支记录 + `sast-evidence` 中 `reports/bandit.json` + CI 配置审查。

#### AC-SEC-22 依赖与构建供应链

- **威胁场景**：依赖漂移或恶意升级；GitHub Actions 被篡改；CI 权限过大。
- **强制要求**：
  1. 后端依赖版本约束、前端提交 lockfile；升级需经 PR 与 CI。
  2. GitHub Actions 按 commit SHA 固定（或至少启用 Dependabot 持续跟踪并评审升级）；workflow `permissions` 保持最小（当前 `contents: read`）。
  3. 发布构建记录依赖清单，保证可复现。
- **实现约束**：依赖锁定文件入库；Dependabot 配置覆盖 pip 与 npm；新增 action 时按 SHA 引用。
- **验证方法**：手工审查依赖锁定与 workflow 配置；Dependabot 告警记录。
- **证据形式**：配置审查记录 + 依赖清单（SBOM 可选）。
- **M5 实现证据**：`requirements.lock`；CI `supply_chain` job 按锁文件 audit 并用固定版本 `cyclonedx-bom` 生成、上传 CycloneDX SBOM。

### 5.5 配置、部署与媒体生命周期

#### AC-SEC-23 启动期配置安全校验

- **威胁场景**：生产环境误用开发默认值（临时密钥、非 Secure Cookie、开放文档）、CORS 通配、默认数据库凭据，导致会话不安全或跨站读取。
- **强制要求**：`CMS_ENV=prod` 时：
  1. 必须显式设置至少 32 字符的 `CMS_SECRET_KEY`（M0 已实现）；
  2. `CMS_COOKIE_SECURE=true`，`CMS_COOKIE_SAMESITE` 不得为 `none`（除非明确跨站且已启用 Secure）；
  3. `CMS_ALLOWED_ORIGINS` 不得包含 `*`；
  4. 生产数据库凭据不得使用 `.env.example` 的默认值；
  5. 任一条件不满足时进程拒绝启动。
- **实现约束**：在 `Settings` 的 `model_validator` 中集中校验；部署清单与健康检查同步；多 worker 场景禁止临时密钥（生产已强制显式密钥）。
- **验证方法**：单元测试覆盖各失败组合与通过组合；手工审查部署配置。
- **证据形式**：`backend/tests/test_config.py` 扩展节点 + 部署检查表。
- **M5 实现证据**：生产默认数据库凭据触发启动拒绝；`backend/tests/test_security_hardening.py` 同时验证生产 `/docs` 返回 404。

#### AC-SEC-24 媒体删除与引用保护

- **威胁场景**：删除仍被内容引用的媒体导致线上破图；越权删除他人媒体或其他站点媒体。
- **强制要求**：
  1. 仅具备 `media.write` 的用户可删除媒体；被草稿或已发布内容引用时返回 409 `CONFLICT` 并列出引用。
  2. 跨站点、跨用户删除统一 404 `NOT_FOUND`。
  3. 媒体删除写入审计日志（见 AC-SEC-17）。
- **实现约束**：删除前查询引用关系（页面区块、文章封面与正文）；采用软删除或延迟清理，避免发布快照引用失效；仓储查询带 `site_id`。
- **验证方法**：集成测试（未引用可删、被引用 409、跨站/跨用户 404）；审计断言；手工审查引用查询。
- **证据形式**：pytest 节点 + 审计样例 + 审查记录。

## 6. 与 spec AC 的映射

映射基于 `docs/spec.md` 11.5 的现行编号（M0 冻结版本，AC-001~AC-034）。M0 合并后已完成一次复核；本文件不修改 spec 与追踪链，只给出对齐建议。

| AC-SEC | spec AC | 关系 | 建议动作 |
| --- | --- | --- | --- |
| AC-SEC-01 | AC-001 | 覆盖 | spec 11.5 引用本文件 |
| AC-SEC-02 | AC-002 | 覆盖 | 同上 |
| AC-SEC-03 | AC-002、AC-012 | 补充 | 在 AC-012 明确自审与所有权 reason |
| AC-SEC-04 | AC-007 | 覆盖 | spec 11.5 引用本文件 |
| AC-SEC-05 | AC-007 | 覆盖 | 同上 |
| AC-SEC-06 | AC-003 | 覆盖 | 补充“唯一约束含 site_id” |
| AC-SEC-07 | AC-003 | 覆盖 | 同上 |
| AC-SEC-08 | AC-003 | 补充 | 新增“站点上下文不可由客户端覆盖” |
| AC-SEC-09 | AC-004 | 覆盖 | spec 11.5 引用本文件 |
| AC-SEC-10 | AC-004 | 覆盖 | 同上 |
| AC-SEC-11 | AC-004 | 覆盖 | 同上 |
| AC-SEC-12 | AC-005 | 覆盖 | spec 11.5 引用本文件 |
| AC-SEC-13 | AC-005 | 覆盖 | 同上 |
| AC-SEC-14 | AC-005 | 覆盖 | 同上 |
| AC-SEC-15 | AC-006 | 覆盖 | 补充登录 CSRF 与 Origin 校验 |
| AC-SEC-16 | AC-007、AC-026 | 补充 | 明确限速阈值与多实例要求；限速暂无独立 spec AC |
| AC-SEC-17 | 无 | 新增 | 建议 spec 新增审计 AC；当前编号至 AC-034，新增需从 AC-035 起 |
| AC-SEC-18 | 无 | 新增 | 建议 spec 新增保留与去敏 AC（AC-035 起） |
| AC-SEC-19 | 无 | 新增 | 建议 spec 新增 CSP 与安全响应头 AC（AC-035 起） |
| AC-SEC-20 | AC-034（部分） | 部分覆盖 | 生产文档关闭与 no-store 并入 AC-034 或新增 AC |
| AC-SEC-21 | AC-023 | 扩展 | AC-023 的 gate 现绑定 `scripts/check_contract.py` 与 `scripts/check_traceability.py`；Gitleaks、pip-audit 与 Bandit 已在 CI，并由 `ci-gate` 统一阻断 |
| AC-SEC-22 | 无 | 新增 | 建议 spec 新增依赖与构建供应链 AC（AC-035 起） |
| AC-SEC-23 | AC-034（部分） | 部分覆盖 | Cookie/CORS 等启动期校验已由 AC-034 覆盖；其余环境校验建议补充 |
| AC-SEC-24 | AC-024 | 覆盖 | spec 11.5 引用本文件 |

spec 现行 AC-001~AC-034 已冻结；本文件建议的新增项需从 AC-035 起编号，并在 `docs/spec.md` 与 `docs/traceability.json` 同步登记。

## 7. 落地建议

1. **测试组织**：建议在 `backend/tests/security/` 下按章节拆分（`test_authn.py`、`test_rbac.py`、`test_session.py`、`test_login.py`、`test_site_scope.py`、`test_richtext.py`、`test_upload.py`、`test_csrf.py`、`test_audit.py`、`test_headers.py`），节点名与 AC-SEC 一一对应，便于追踪链绑定。
2. **契约门禁扩展**：在现有 `scripts/check_contract.py` 基础上增加两项检查：非 public 操作必须声明 `sessionCookie`（已实现）；公开操作仅允许出现在 `/public/v1/*`、`/healthz` 与登录接口。
3. **CI 安全 job**：Gitleaks 全历史密钥扫描与 pip-audit/OSV 依赖审计已由 PR #7 落地为 `secret_scan`、`dependency_audit`，并由 `ci-gate` 汇总阻断；M2 起按需增加 npm/pnpm audit。
4. **上线检查清单**：生产环境变量（AC-SEC-23）、Cookie 属性、CSP/响应头、`/docs` 关闭、审计保留策略、依赖扫描结果，全部留档。

## 8. 假设与未决项

- `docs/spec.md` 与契约已在 M0 合并冻结（当前 main）；第 6 章映射已按现行 AC 编号复核。
- 审计日志存储介质未定（数据库表或外部日志服务）；本文件只约束字段、事件、保留期与去敏，不约束实现选型。
- CSP 与安全响应头的下发位置取决于部署（后端、反向代理或 CDN）；验收以最终响应头为准，不限定实现层。
- 媒体独立域名尚未确定；若与站点同域，必须启用 `nosniff`、`Content-Disposition` 并继续禁止 SVG，验收标准不变。
- 依赖扫描与 SAST 已落地：pip-audit/OSV、Gitleaks、Bandit 分别作为独立 required job 执行；验收标准不绑定具体工具。
- “首版禁用自定义 HTML/JS”是硬约束；若未来开放，需重新安全评审本文件与 spec 第 9 章，并新增 CSP 例外评审流程。

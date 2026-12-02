# cms-site 产品与技术规格

- 文档版本：M0（范围与契约冻结）
- 适用范围：单站点企业官网 CMS，管理端 + 公开站点 + 静态发布
- 契约源：`contracts/openapi.yaml`（生成 `contracts/openapi.lock.json`）
- 追踪链：`docs/traceability.json`（由 `scripts/check_traceability.py` 校验）
- 状态：已冻结，可进入 M1 实现；变更需同时更新规格、契约、追踪链与验收标准

## 1. 产品概述

cms-site 面向企业官网的日常内容运营：编辑与作者维护频道、页面、文章、标签和媒体，审核员完成内容审核，编辑触发静态发布，访客访问由 SSG 生成的公开站点。

首版坚持三条产品原则：

1. **组件化优先**：页面由受 schema 约束的区块装配，运营人员调整版式不需要开发介入。
2. **契约先行**：管理端与公开端接口先形成 OpenAPI 契约，前端类型与后端实现都以契约为准。
3. **安全默认**：不使用自定义 HTML/JS；富文本白名单清洗、上传文件真实类型校验、会话与权限隔离在首版即落地。

## 2. MVP 范围与非目标

### 2.1 MVP 范围

| 能力域 | 范围 | 追踪编号 |
| --- | --- | --- |
| 认证与会话 | 邮箱密码登录、登出、当前用户、会话过期、CSRF | F-001 / WF-001 / SM-004 |
| 角色与权限 | 管理员、编辑、作者、审核员；权限矩阵；站点隔离 | F-002 / WF-002 / AC-001~003 |
| 站点配置 | 站点名称、域名、locale、SEO 默认值、Organization 信息 | F-003 / WF-003 |
| 导航 | 最多两级的主导航 | F-003 / CMP-004 |
| 频道树 | 最多两级、支持排序、移动、slug 路径 | F-004 / WF-004 / SM-001 |
| 页面 | 页面元数据 + 区块装配；乐观锁保存 | F-005 / WF-005 / WF-014 |
| 文章 | 标题、摘要、清洗后的富文本、封面、标签、作者 | F-006 / WF-006 |
| 标签 | 标签 CRUD、文章关联 | F-006 / CMP-010 |
| 媒体 | 图片与 PDF 上传、真实类型校验、元数据、引用 | F-007 / WF-007 / SM-005 |
| 审核流转 | 草稿 → 待审 → 已批准 → 已发布 → 已下线 | F-008 / SM-001 |
| 预览 | 带签名令牌、可过期的草稿预览链接 | F-009 / WF-009 / SM-003 |
| 发布 | 发布批次、静态快照、下线、回滚、租约 Worker 幂等 | F-010 / WF-010~012 / SM-002 |
| SEO | meta/canonical/slug/OG、sitemap、robots、301、JSON-LD | F-011 / WF-016~017 |
| 公开读取 | 供 SSG 构建读取站点、频道、页面、文章、sitemap 数据 | F-012 / WF-013 |
| 质量门禁与运行探针 | OpenAPI 锁文件、契约覆盖、追踪链、覆盖率硬门禁、健康检查 | F-013 / WF-015 / AC-022~023、AC-025~027 |

### 2.2 非目标（首版明确不做）

| 非目标 | 说明 |
| --- | --- |
| 多语言 / i18n | 只维护一个 `locale`；内容与路径不做语言维度拆分。 |
| 评论、会员、电商 | 不含用户生成内容、登录会员区、商品与订单。 |
| 多租户管理 UI | 数据模型预留 `site_id`，但首版只运行一个站点，无站点切换与站点管理界面。 |
| 自定义 HTML/JS | 区块与富文本都不允许运营人员写入脚本；富文本按白名单清洗。 |
| 可视化自由拖拽建站 | 页面按区块顺序装配，不允许任意定位、任意 CSS。 |
| 自定义工作流 | 状态机固定为本文 SM-001，不提供可配置审批链。 |
| 内容版本 diff / 实时协作 | 发布快照可回滚，但不提供逐字符 diff 与多人实时编辑。 |
| 全文检索 | 管理端仅提供标题/名称关键词过滤，不接入搜索引擎。 |
| 开放 API / Personal Access Token | 首版只有会话认证的管理端与只读公开端。 |
| CDN / 对象存储的具体接入 | 发布产物与媒体存储先通过接口抽象，MVP 使用本地文件系统。 |

## 3. 术语

| 术语 | 含义 |
| --- | --- |
| 站点（Site） | 一个品牌官网的配置边界；所有业务表都带 `site_id`。首版固定一个站点。 |
| 频道（Channel） | 内容的栏目树节点，最多两级；频道路径参与内容 URL。 |
| 页面（Page） | 由有序区块组成的独立页面，例如首页、关于我们。 |
| 文章（Article） | 进入频道列表与详情页的长内容，带标签、封面与作者。 |
| 区块（Block） | 组件实例，结构固定为 `{id, type, schema_version, config, slots}`。 |
| 区块 schema | 某个 `type` + `schema_version` 的 JSON Schema 与槽位声明。 |
| 修订（Revision） | 内容每次保存递增的版本号，用于乐观锁与发布快照定位。 |
| 发布批次（Release） | 一次静态站点构建与切换的记录，状态见 SM-002。 |
| 发布快照（Snapshot） | 发布批次对应的不可变静态产物目录。 |
| 预览令牌（Preview Token） | 指向单个草稿资源的短期签名凭证。 |
| outbox | 与业务事务同库写入的待执行任务表，保证“业务成功则任务必达”。 |
| job_runs | Worker 任务执行记录，带租约、重试次数与唯一业务键，保证幂等。 |

## 4. 角色与权限

### 4.1 角色定义

| 角色 | 代码 | 职责 |
| --- | --- | --- |
| 管理员 | `admin` | 站点配置、内容、审核、发布、媒体与标签的全部权限。 |
| 编辑 | `editor` | 管理频道、编辑全部内容、审核、发布/下线/回滚、管理标签与媒体。 |
| 作者 | `author` | 创建与编辑**本人**的草稿、提交审核、上传媒体。 |
| 审核员 | `reviewer` | 阅读全部内容，执行通过/驳回；不编辑内容、不发布。 |

### 4.2 权限矩阵

| 权限 | admin | editor | author | reviewer | 说明 |
| --- | :---: | :---: | :---: | :---: | --- |
| `site.read` | ✓ | ✓ | ✓ | ✓ | 读取站点配置与导航 |
| `site.manage` | ✓ |  |  |  | 修改站点配置与导航 |
| `channel.read` | ✓ | ✓ | ✓ | ✓ | 读取频道树 |
| `channel.manage` | ✓ | ✓ |  |  | 创建、修改、移动、删除频道 |
| `content.read` | ✓ | ✓ | ✓ | ✓ | 读取页面/文章；作者只读自己的草稿 |
| `content.write` | ✓ | ✓ | ✓（仅本人） |  | 创建/编辑/删除草稿、提交审核、创建预览 |
| `content.review` | ✓ | ✓ |  | ✓ | 通过/驳回 |
| `content.publish` | ✓ | ✓ |  |  | 下线内容 |
| `tag.manage` | ✓ | ✓ |  |  | 标签 CRUD |
| `media.read` | ✓ | ✓ | ✓ | ✓ | 读取媒体库 |
| `media.write` | ✓ | ✓ | ✓ |  | 上传、修改 alt、删除未被引用媒体 |
| `block.read` | ✓ | ✓ | ✓ | ✓ | 读取区块 schema |
| `publish.read` | ✓ | ✓ |  |  | 查看发布批次 |
| `publish.manage` | ✓ | ✓ |  |  | 创建发布、回滚 |
| `authenticated` | ✓ | ✓ | ✓ | ✓ | 任意已登录会话可执行（登出、读取当前用户） |
| `public` | 匿名 | 匿名 | 匿名 | 匿名 | 公开读取与登录 |

`x-required-permission` 的取值集合与上表一致；追踪链校验会拒绝未声明的权限。

### 4.3 会话与 CSRF

- 登录成功后服务端写入 `cms_session` Cookie：`HttpOnly`、`SameSite=Lax`，默认 8 小时过期，登录时轮换会话标识。
- 生产环境强制 `Secure` + `HttpOnly`；`SameSite=None` 必须同时启用 `Secure`。配置校验拒绝生产环境 `cookie_secure=false` 或 `cookie_httponly=false`，不允许以不安全默认值启动。
- 登录响应返回 `csrf_token`；所有管理端写请求（POST/PUT/PATCH/DELETE，登录除外）必须携带 `X-CSRF-Token`，缺失或不匹配返回 403 `FORBIDDEN`，`details.reason=CSRF_INVALID`。
- 登录接口豁免 CSRF 令牌，但必须校验 `Origin`/`Referer` 与站点域名一致，防止登录 CSRF。
- CORS 只允许显式来源白名单；因为携带凭证，禁止 `*` 通配源（配置校验直接拒绝），并收窄方法与请求头。
- 登出、改密后当前会话立即失效；过期会话返回 401 `UNAUTHENTICATED`。
- 登录失败统一返回 401，不区分邮箱是否存在；同一 IP/账号连续失败触发限速，返回 429 `RATE_LIMITED`。

### 4.4 站点隔离（tenant isolation）

- 所有业务表包含非空 `site_id`，唯一约束都包含 `site_id`（如 slug、频道路径、标签名）。
- 请求上下文解析当前站点并注入仓储层；仓储层禁止无 `site_id` 条件的读写，代码评审将此项列为 P0。
- 跨站点资源 ID 的读取、修改、删除统一返回 404 `NOT_FOUND`，不暴露资源是否存在。
- 首版只有一个站点，但实现不得依赖“只有一条数据”的假设。

## 5. 内容模型

### 5.1 站点（Site）

| 字段 | 类型 | 约束/说明 |
| --- | --- | --- |
| `id` | UUID | 主键 |
| `name` | string(120) | 站点名称 |
| `domain` | string(255) | 主域名，用于 canonical、sitemap 绝对地址 |
| `locale` | string(20) | 如 `zh-CN` |
| `seo_defaults` | object | `title_suffix`、`default_description`、`default_og_image_url` |
| `organization` | object | Organization JSON-LD：`name`、`url`、`logo_url`、`same_as[]` |
| `revision` | int ≥ 1 | 每次成功更新 +1；`PATCH /site` 必须回传，过期返回 409 |
| `created_at` / `updated_at` | datetime | UTC |

站点配置修改不会自动触发发布；下一次发布批次生效。

### 5.2 频道树（Channel）

| 字段 | 类型 | 约束/说明 |
| --- | --- | --- |
| `id` | UUID | 主键 |
| `site_id` | UUID | 租户隔离 |
| `parent_id` | UUID nullable | 为空表示一级频道 |
| `name` | string(80) | 展示名称 |
| `slug` | string(80) | 同级唯一；小写字母/数字/连字符 |
| `path` | string(255) | 一级为 `/{slug}`，二级为 `/{parent_slug}/{slug}` |
| `description` | string(500) nullable | 频道描述 |
| `sort_order` | int ≥ 0 | 同级排序，稳定排序键为 `(sort_order, id)` |
| `status` | enum | `enabled` / `disabled`；disabled 不出现在公开端 |
| `revision` | int ≥ 1 | 每次成功更新 +1；PATCH 与 move 都必须回传 |
| `created_at` / `updated_at` | datetime | UTC |

约束：

- 频道元数据（名称、slug、描述、状态）通过 `PATCH /channels/{id}` 更新；父节点与排序只能通过 `POST /channels/{id}/move` 调整，避免两个入口产生冲突。
- 深度最多两级：不允许给二级频道再挂子频道；移动频道时若目标父节点有父节点则拒绝。
- 不允许把频道移动到自己或自己的后代下（首版只有两级，仍显式校验）。
- 频道 slug 或父节点变化会改变其下内容路径，必须登记 301 重定向。
- 只有空频道（无子频道、无页面/文章）可以删除。

### 5.3 页面（Page）

| 字段 | 类型 | 约束/说明 |
| --- | --- | --- |
| `id` | UUID | 主键 |
| `site_id` | UUID | 租户隔离 |
| `channel_id` | UUID | 所属频道 |
| `title` | string(200) | 页面标题 |
| `slug` | string(80) | 站点内全局唯一（页面与文章共享命名空间） |
| `path` | string(255) | 频道 path + `/{slug}` |
| `status` | enum | 见 SM-001 |
| `revision` | int ≥ 1 | 每次保存 +1，用于乐观锁 |
| `blocks` | Block[] ≤ 200 | 有序区块列表 |
| `seo` | object | 见第 9 章 |
| `published_revision` | int nullable | 当前线上快照包含的修订号 |
| `published_at` | datetime nullable | 当前修订首次进入线上快照的时间 |
| `created_at` / `updated_at` | datetime | UTC |

页面即区块装配结果；页面元数据与区块分别保存，避免编辑标题时覆盖他人的区块修改。

### 5.4 文章（Article）

| 字段 | 类型 | 约束/说明 |
| --- | --- | --- |
| `id` | UUID | 主键 |
| `site_id` | UUID | 租户隔离 |
| `channel_id` | UUID | 所属频道 |
| `title` | string(200) | 标题 |
| `slug` | string(80) | 站点内全局唯一（与页面共享命名空间） |
| `path` | string(255) | 频道 path + `/{slug}` |
| `summary` | string(500) | 列表摘要；为空时由正文前 160 字生成 |
| `body_html` | text | 服务端白名单清洗后的 HTML，最大 200,000 字符 |
| `cover_media_id` | UUID nullable | 封面媒体 |
| `author_id` | UUID | 作者；作者只能编辑自己的草稿 |
| `tags` | TagRef[] ≤ 30 | 标签 |
| `status` | enum | 见 SM-001 |
| `revision` | int ≥ 1 | 每次保存 +1 |
| `seo` | object | 见第 9 章 |
| `published_revision` | int nullable | 线上快照包含的修订号 |
| `published_at` | datetime nullable | 首次发布到线上的时间 |
| `created_at` / `updated_at` | datetime | UTC |

正文采用清洗后的 HTML 而不是任意 JSON AST，便于编辑器与静态渲染复用同一套白名单规则。

### 5.5 标签（Tag）

| 字段 | 类型 | 约束/说明 |
| --- | --- | --- |
| `id` | UUID | 主键 |
| `site_id` | UUID | 租户隔离 |
| `name` | string(50) | 站点内唯一 |
| `slug` | string(80) | 站点内唯一 |
| `revision` | int ≥ 1 | 每次成功更新 +1；更新必须回传 |
| `created_at` | datetime | UTC |

删除标签会解除文章关联，不删除文章；标签页与标签路径变更同样登记 301。

### 5.6 媒体（Media）

| 字段 | 类型 | 约束/说明 |
| --- | --- | --- |
| `id` | UUID | 主键 |
| `site_id` | UUID | 租户隔离 |
| `filename` | string(255) | 原始文件名，仅展示；不参与存储路径 |
| `storage_key` | string(128) | 随机生成，禁止路径穿越 |
| `mime_type` | enum | 依据 magic number 判定：jpeg/png/webp/gif/pdf |
| `size_bytes` | int | 上限由 `CMS_UPLOAD_MAX_BYTES` 控制，默认 10 MiB |
| `width` / `height` | int nullable | 图片尺寸；PDF 为 null |
| `sha256` | string(64) | 内容校验和 |
| `alt_text` | string(200) nullable | 无障碍替代文本 |
| `created_by` | UUID | 上传者 |
| `revision` | int ≥ 1 | 每次成功更新 +1；PATCH 必须回传 |
| `created_at` | datetime | UTC |

禁止 SVG（可携带脚本），禁止可执行文件；图片解码失败或尺寸超过 12,000 px 拒绝。

### 5.7 导航（Navigation）

- 站点级主导航，最多两级，单项子节点 ≤ 30。
- 每项包含 `id`、`label`、`url`、可选 `page_id`；`url` 只允许单斜杠站内相对路径或 `https://` 绝对地址，禁止 `javascript:`、`data:`、协议相对 URL（`//host`）与其他 scheme。
- 导航配置带 `revision`，全量替换时客户端必须回传，过期返回 409。
- 导航不参与内容状态机，修改后随下一次发布批次生效。

## 6. 区块协议

### 6.1 结构

```json
{
  "id": "0192f0c4-7a1e-7c3a-9d21-3f5a1b2c4d5e",
  "type": "hero_banner",
  "schema_version": "1.0",
  "config": {"title": "让内容运营更简单", "image_media_id": "..."},
  "slots": {
    "actions": [
      {
        "id": "0192f0c4-7a1e-7c3a-9d21-3f5a1b2c4d5f",
        "type": "button_link",
        "schema_version": "1.0",
        "config": {"label": "联系我们", "href": "/contact"},
        "slots": {}
      }
    ]
  }
}
```

### 6.2 校验规则

1. `type` 必须存在于区块注册表；未知类型返回 422 `VALIDATION_ERROR`。
2. `schema_version` 必须命中该类型已发布的版本，且不能是 `deprecated`；不兼容返回 422。
3. `config` 按对应版本的 JSON Schema 校验；未知字段默认拒绝（`additionalProperties: false` 的 schema 为准）。
4. `slots` 的键必须在该区块 schema 声明内；槽位内区块类型不得超过 `allowed_types`，为空表示不限制。
5. 单页区块总数 ≤ 200；单槽位 ≤ 50；嵌套深度 ≤ 5（首版实际组件不超过 3 层）。
6. `id` 由客户端生成 UUID 并在页面内唯一；重复 id 返回 422。
7. 公开渲染遇到注册表缺失的 `type`（例如已下线组件）时：跳过该区块并记录 warning/指标，页面仍返回 200；其余区块正常输出，禁止把未知 `config` 透传到前端，也禁止 500。

### 6.3 版本演进

- 区块 schema 只追加版本，不原地修改已发布版本。
- 旧版本可标记 `deprecated=true`，编辑器不得新建该版本，但已存内容仍可读取与渲染。
- 删除区块类型前必须完成内容迁移，迁移脚本与发布批次分开执行。
- 首版不提供自定义 HTML/JS 区块，也不允许在 config 中存放脚本 URL 或 `javascript:` 链接。
- 公开端只渲染当前发布快照中仍被注册的区块类型；未知类型按 6.2 的降级规则处理，保证历史内容不会因组件下线导致整页 500。

### 6.4 注册与读取

- 服务端注册表是唯一事实来源；`GET /api/v1/blocks/schemas` 提供给编辑器渲染表单。
- 保存页面区块时再次执行服务端校验，不信任前端校验结果。
- 槽位声明包含 `min_items`、`max_items`、`unique_items`；服务端按这些约束和 `allowed_types` 校验整棵区块树。
- 动态区块只返回 `data_requirement`（source/collection/limit/params）元数据；数据由前端 `BlockDataResolver` 批量解析，后端不注入取数结果。
- 公开端返回解析后的区块数据，媒体引用转换为最终 URL，渲染层不得执行 config 中的任意脚本。

### 6.5 M4 公开渲染实现

- Worker `redirects.json` 已由路径变更登记生成；页面/文章和频道路径变更会形成直接 301，发布时冻结进批次。
- sitemap 已输出 `loc`、`lastmod`、`changefreq` 与 `priority`，并由公开 API 返回同构数据。
- `list` 区块的条目数据由公开渲染层 `BlockDataResolver` 通过公开文章 API 注入；Worker 产物包含结构化 `content.json` 供前端 SSG 使用。
- `rich_text` 的列表项在 M3 已输出为合法 `<ul><li>…</li></ul>` 结构。
- 预览 HTTP 消费入口的 token 走 `X-Preview-Token` Header，响应带 no-store/no-referrer/CSP；限流、签发与访问审计均落共享数据库，日志不记录 token。
- 公开读取与预览使用数据库共享限流和短时缓存；缓存 key 包含 active release，公共读取成功/失败均写访问审计。
- `content.json` 已移除资源/修订/封面媒体 ID，并移除标签内部 ID；`channel_id` 保留为公开快照频道关联键，供 `page-data.json` hydration。部署 `manifest.json` 按 PR #33 校验器保留 `resource_id/revision_id`，不做破坏性最小化。每条内容路径与频道同时登记 `page-data.json` artifact，并包含列表/频道 hydration 数据。`ReleaseView.error` 对外脱敏、Worker 逐站点凭据隔离、临时/过期产物清理与 Worker 降权继续按部署项跟踪。
- 部署快照由私有 release runner 上的 `release-snapshot.yml` 从 active release 导出并上传；部署 dist 使用 `site-dist-<release_id>` 独立命名空间，不写回 Worker `release_artifacts`。

## 7. 工作流与状态机

### 7.1 SM-001 内容状态机（页面 / 文章）

状态：

| 状态 | 含义 |
| --- | --- |
| `draft` | 草稿，可编辑；可能有历史线上版本 |
| `pending_review` | 待审，编辑锁定，等待审核员 |
| `approved` | 已批准，等待下一次发布批次 |
| `published` | 当前修订已进入线上快照 |
| `offline` | 已下线，公开端不可见；历史快照保留 |

迁移：

| 从 | 到 | 动作 | 所需权限 | 触发接口 |
| --- | --- | --- | --- | --- |
| draft | pending_review | submit_review | `content.write` | API-020 / API-030 |
| pending_review | draft | withdraw | `content.write` | API-059 / API-060（作者撤回本人内容，编辑/管理员可撤回任意内容） |
| pending_review | draft | reject | `content.review` | API-022 / API-032 |
| pending_review | approved | approve | `content.review` | API-021 / API-031 |
| approved | draft | edit | `content.write` | API-017 / API-028 |
| approved | published | release_succeeded | `system` | API-047 的 Worker |
| published | draft | edit | `content.write` | API-017 / API-028 |
| published | offline | unpublish | `content.publish` | API-023 / API-033 |
| draft | offline | unpublish_live_version | `content.publish` | API-023 / API-033（存在线上版本时） |
| offline | pending_review | submit_review | `content.write` | API-020 / API-030 |

规则：

- 非法迁移返回 409 `CONFLICT`；同一状态重复提交保持幂等。
- 作者只能操作自己的草稿；编辑与管理员可操作全部内容；审核员不能编辑。
- 任何人不得审核自己创建或最后提交的内容（四眼原则），违反返回 403。
- 已发布内容被编辑后状态回到 `draft`，但线上快照继续服务旧版本，直到新批次发布成功。
- 下线只改变内容状态并触发一次移除发布；历史快照不删除，回滚可恢复。
- 下线推进 publish slot version，使既有排队普通发布失效；删除不推进屏障以避免破坏已排队 unpublish，但 Worker stage/confirm 都会复查 ReleaseItem 对应资源未删除且非 offline（rollback 仅允许恢复 offline）。
- 已发布（`published_revision` 非空）的内容不能硬删除，必须先下线。
- 每次状态迁移写入审计记录：操作者、动作、前后状态、意见、request_id、时间。

### 7.2 SM-002 发布批次状态机

| 状态 | 含义 |
| --- | --- |
| `queued` | 已入队，等待 Worker 领取 |
| `running` | Worker 持租约构建中 |
| `succeeded` | 快照构建完成且线上指针已切换 |
| `failed` | 构建失败或租约多次超时；线上版本不变 |

迁移：

| 从 | 到 | 动作 | 所需权限 |
| --- | --- | --- | --- |
| queued | running | worker_claimed | `system` |
| running | succeeded | worker_completed | `system` |
| running | failed | worker_failed | `system` |
| running | queued | lease_expired | `system` |
| failed | queued | retry | `publish.manage`（API-061） |

终态 `succeeded` / `failed` 不可回退为其他状态；`POST /publishing/releases/{release_id}/retry` 只允许 failed 批次，复用原内容选择重新入队，历史失败记录保留，新构建写入独立产物目录，不得复用已成功的快照目录名。

### 7.3 SM-003 预览令牌状态机

| 状态 | 含义 |
| --- | --- |
| `active` | 令牌有效，可读取对应草稿 |
| `expired` | 超过 TTL（默认 30 分钟） |
| `revoked` | 内容下线、删除或主动失效 |

迁移：`active → expired`（ttl_elapsed，system）；`active → revoked`（content_unpublished / content_deleted）。令牌使用 HMAC 签名，绑定 `resource_type + resource_id + exp`，不能访问其他资源。

### 7.4 SM-004 会话状态机

`anonymous → authenticated`（login，public）；`authenticated → expired`（ttl_elapsed，system）；`authenticated → revoked`（logout，authenticated）；`expired/revoked → authenticated`（重新登录）。

### 7.5 SM-005 媒体处理状态机

`received → validated`（magic_number_passed）或 `received → rejected`（magic_number_failed / size_exceeded）；`validated → ready`（metadata_stored）。拒绝的临时文件立即删除，不进入媒体库。

### 7.6 发布流水线

发布采用“事务内写记录 + outbox 任务 + 租约 Worker”的可靠异步模式：

1. 编辑调用 `POST /api/v1/publishing/releases`。服务端在**同一数据库事务**写入 `releases(status=queued)` 与 outbox 记录，返回 202。
2. Worker 通过 `SELECT ... FOR UPDATE SKIP LOCKED` 领取任务，写入 `job_runs(lease_owner, lease_expires_at)`；业务唯一键防止同一批次重复构建。
3. Worker 读取所有 `approved` 内容的指定修订与站点配置，构建不可变快照：页面 HTML、文章 HTML、sitemap.xml、robots.txt、redirects 规则与静态资源清单。
4. 快照写入 `releases/<release_id>/`；成功后原子切换 `current` 指针（MVP 为符号链接，后续可替换为对象存储版本指针）。
5. 同一事务内把 included 内容的 `published_revision` 更新为快照修订、状态改为 `published`，批次改为 `succeeded`。
6. 任一步失败：批次标记 `failed` 并记录摘要错误；`current` 指针保持原值，线上不受影响；outbox 任务可重试。
7. 租约到期未续租时，其他 Worker 可接管；因产物写入独立目录并使用唯一键，重复执行不会污染线上快照。
8. 幂等：创建发布必须携带 `Idempotency-Key`；24 小时内相同键映射到同一 `release_id`，重复提交返回同一批次与原 HTTP 状态，不重复构建。
9. 重试：failed 批次可通过 `POST /api/v1/publishing/releases/{release_id}/retry` 回到 queued；重试复用原批次的内容选择，产生新的构建尝试与独立快照目录。

下线：`POST /pages/{id}/unpublish` 或 `POST /articles/{id}/unpublish` 把内容置为 `offline`，并在同事务写入 `trigger=unpublish` 的发布批次；Worker 从线上产物移除对应路径，sitemap 同步移除。

回滚：`POST /api/v1/publishing/rollback` 指定一个 `succeeded` 批次。服务端创建 `trigger=rollback` 的新批次，产物直接复用目标快照并原子切换指针，不重新构建内容。回滚后各内容的 `published_revision` 更新为目标快照中的值。

软删除内容不会被回滚隐式恢复：目标批次包含已删除页面/文章时返回 409 `TARGET_RELEASE_HAS_DELETED_CONTENT`；仅 `offline` 内容可通过回滚恢复。已排队回滚在激活前也会复查资源删除状态，失败时不得复活内容。

## 8. SEO 规范

### 8.1 字段与回退规则

| 输出 | 来源与回退 |
| --- | --- |
| `<title>` | `seo.title` → `内容标题 + seo_defaults.title_suffix`；最长 70 字符，超出按词边界截断。 |
| `meta description` | `seo.description` → 文章 `summary` → `seo_defaults.default_description`；最长 300 字符。 |
| `canonical` | `seo.canonical_url` → `https://{site.domain}{path}`；始终为绝对地址，不带查询串。 |
| `og:title` / `og:description` | 分别回退到 `<title>` / description。 |
| `og:image` | `seo.og_image_url` → 封面媒体 → `seo_defaults.default_og_image_url`；输出绝对地址。 |
| `robots` | `seo.noindex=true` 输出 `noindex,follow`；预览页强制 `noindex,nofollow`。 |

### 8.2 slug 与路径

- slug 格式：`^[a-z0-9]+(?:-[a-z0-9]+)*$`，长度 1–80。
- 页面与文章共享站点内 slug 命名空间，保证 `/public/v1/pages/{slug}` 与文章详情无歧义；频道 slug 在同级唯一，标签 slug 独立唯一。
- 保留字不可用：`api`、`public`、`preview`、`admin`、`assets`、`media`、`sitemap`、`robots`、`healthz`。
- 内容路径 = 频道 path + `/{slug}`；一级频道内容为 `/{channel_slug}/{slug}`，根频道或特殊页面由 M1 的站点配置决定，路径必须全站唯一。
- slug 变更必须登记 301；如果目标路径已被占用，拒绝修改（409）而不是覆盖。

### 8.3 sitemap 与 robots

- `/sitemap.xml` 只包含当前线上快照中 `published` 的页面与文章，`lastmod` 取内容 `updated_at`，`changefreq` 与 `priority` 使用站点默认值（文章 weekly/0.7，页面 monthly/0.8，首页 weekly/1.0）。
- `/robots.txt` 固定包含 `Sitemap: https://{domain}/sitemap.xml`，并 `Disallow: /api/`、`Disallow: /preview/`、`Disallow: /admin/`。
- 预览页、草稿、下线内容不进入 sitemap。

### 8.4 301 重定向

- 触发场景：页面/文章 slug 变更、文章换频道、频道 slug 或父节点变更、标签 slug 变更。
- 每个旧路径只登记一次，直接指向最终路径；禁止链式跳转与循环。检测到循环返回 409。
- 重定向表随发布批次生成静态规则；公开端 `GET /public/v1/redirects` 提供给 SSG。
- 不支持运营人员手工录入任意重定向（首版范围外）。

### 8.5 JSON-LD

- 所有公开页面输出 `Organization`：`name`、`url`、`logo`、`sameAs`，数据来自站点配置。
- 文章详情页额外输出 `Article`：`headline`、`description`、`image`、`datePublished`、`dateModified`、`author`（Person/Organization）、`mainEntityOfPage`、`publisher`。
- JSON-LD 通过 `<script type="application/ld+json">` 输出，内容由服务端序列化，禁止运营人员写入任意脚本。
- 结构化数据必须通过 schema.org 必填字段校验（AC-021）。

## 9. 安全规范

### 9.1 认证与密码

- 密码使用 Argon2id 哈希（参数采用 OWASP 推荐基线）；如部署环境暂不支持，可回退 bcrypt cost ≥ 12，禁止 MD5/SHA1/明文。
- 密码长度 8–128；登录失败不区分“账号不存在/密码错误”；错误响应与耗时保持近似一致。
- 登录限速：同一 IP 与账号组合 5 次/分钟，超限 429，持续失败触发指数退避。
- 会话 Cookie 属性见 4.3；生产环境必须显式设置 `CMS_SECRET_KEY`，缺失时进程拒绝启动（M0 已实现配置校验）。

### 9.2 RBAC 与站点隔离

- M1 起认证采用路由级默认拒绝：除显式 public allowlist（登录、健康检查、公开读取）外，所有端点默认要求会话；新增路由必须同时写入契约，契约覆盖检查会拒绝未声明认证的非 public 操作。
- 权限校验在路由依赖与服务层双重执行；不得只依赖前端隐藏按钮。
- 所有权校验（作者只能操作本人内容）在服务层完成，跨站点与跨用户访问统一 404/403 且不泄露细节。
- 所有管理端端点声明 `x-required-permission`；追踪链与契约覆盖检查会核对权限集合。

### 9.3 富文本 XSS 白名单

允许标签：`p`、`br`、`strong`、`b`、`em`、`i`、`u`、`s`、`h2`、`h3`、`h4`、`ul`、`ol`、`li`、`blockquote`、`a`、`img`、`figure`、`figcaption`、`table`、`thead`、`tbody`、`tr`、`th`、`td`、`code`、`pre`、`hr`。

允许属性：

- `a`：`href`、`title`、`rel`、`target`；`href` 仅允许 `http/https/mailto` 与站内相对路径；外链自动补 `rel="noopener noreferrer"`。
- `img`：`src`、`alt`、`width`、`height`；`src` 仅允许站内媒体路径与 `https://`。
- 表格：`colspan`、`rowspan`。

一律移除：`script`、`style`、`iframe`、`object`、`embed`、`form`、`input`、`link`、`meta`、所有 `on*` 事件属性、`style` 属性、`javascript:`/`data:` URL。清洗在写入时执行，返回时再做一次防御性校验；清洗失败拒绝保存（422），不静默存原文。

### 9.4 上传安全

- 依据文件头 magic number 判定真实类型；扩展名与 `Content-Type` 只作提示，不参与信任决策。
- 允许：JPEG、PNG、WebP、GIF、PDF；禁止 SVG、HTML、可执行文件与压缩包。
- 默认上限 10 MiB；超过返回 413 `PAYLOAD_TOO_LARGE`；类型不符返回 415 `UNSUPPORTED_MEDIA_TYPE`。
- 原始文件名仅用于展示；存储键随机生成，拒绝包含 `..`、`/`、`\`、控制字符的文件名。
- 媒体通过独立域名或路径提供，响应带 `X-Content-Type-Options: nosniff`；PDF 使用 `Content-Disposition: attachment`。
- 图片解码失败、尺寸超过 12,000 px 或像素总量超过 50 MP 拒绝。

### 9.5 其他基线

- 生产环境仅 HTTPS，Cookie 强制 `Secure` + `HttpOnly`；管理端与公开端同源或使用显式 CORS 白名单，禁止携带凭证时使用 `*` 通配源。
- 请求体大小、分页上限、上传数量均有限制；错误响应不含堆栈与 SQL，`details` 只输出白名单字段。
- 供应链：GitHub Actions 已固定到 commit SHA；gitleaks 与 pip-audit 在 M1 前加入 CI（M0 记录为后续阻断项）。
- 登录请求校验 Origin/Referer；M1 认证实现采用路由级默认拒绝 + public allowlist，并增加按契约遍历非 public 操作断言 401/403 的测试。
- 审计日志记录登录、权限拒绝、内容状态迁移、发布/回滚/下线、媒体删除，保留 180 天。

## 10. API 约定

### 10.1 基础约定

- 管理端前缀 `/api/v1`，公开端前缀 `/public/v1`，系统探针 `/healthz`。
- 资源 ID 为 UUID；时间为 UTC RFC 3339；金额等无关字段不出现。
- 管理端认证使用 `cms_session` Cookie；写操作要求 `X-CSRF-Token`。
- 列表统一 `{items, pagination}`；`page` 从 1 开始，`page_size` 默认 20、最大 100，越界返回 422。树/查找表例外：`GET /public/v1/channels` 返回频道树数组，区块 schema 与 redirects 返回 `{items}` 集合，不分页。
- 乐观锁统一使用资源 `revision`：站点、导航、频道、标签、媒体、页面、文章都暴露 `revision`，所有 Update/Move 请求体必须携带客户端持有的 revision，不一致返回 409 `CONFLICT`。页面区块保存同样使用 `PageBlocksUpdateRequest.revision`。
- 创建发布与回滚必须携带 `Idempotency-Key`；24 小时内相同键返回首次创建的 `Release` 与原 HTTP 状态，不重复构建。无键请求直接 422，不保证幂等。
- 每个操作在契约中显式声明适用业务错误码（401/403/404/409/412/413/415/422/429），`default` 仅作为未预期错误的兜底；客户端按 `error.code` 分支。
- 公开端只读且可缓存；管理端响应默认 `Cache-Control: no-store`。

### 10.2 错误格式

```json
{
  "error": {
    "code": "FORBIDDEN",
    "message": "没有执行该操作的权限",
    "details": {"required_permission": "site.manage", "reason": "MISSING_PERMISSION"},
    "request_id": "5f0c2b9e4d7a4c1e8b3a6d2f9c0e1a4b"
  }
}
```

| code | HTTP | 场景 |
| --- | --- | --- |
| `BAD_REQUEST` | 400 | 请求语义错误（如非法过滤组合） |
| `UNAUTHENTICATED` | 401 | 未登录、会话过期、令牌无效 |
| `FORBIDDEN` | 403 | 权限不足、CSRF 失败、所有权不符 |
| `NOT_FOUND` | 404 | 资源不存在或不属于当前站点 |
| `METHOD_NOT_ALLOWED` | 405 | 方法不支持 |
| `CONFLICT` | 409 | slug 重复、版本冲突、非法状态迁移、被引用不可删 |
| `PRECONDITION_FAILED` | 412 | 发布前置条件不满足（如目标批次未成功） |
| `VALIDATION_ERROR` | 422 | 参数、区块协议、富文本清洗失败 |
| `UNSUPPORTED_MEDIA_TYPE` | 415 | 上传真实类型不允许 |
| `PAYLOAD_TOO_LARGE` | 413 | 上传或请求体超限 |
| `RATE_LIMITED` | 429 | 登录或接口限速 |
| `INTERNAL_ERROR` | 500 | 未预期错误，不返回内部细节 |

权限错误使用 401（未认证）与 403（已认证但权限不足）；403 的 `details.required_permission` 必须给出缺失权限，`details.reason` 取 `MISSING_PERMISSION`、`OWNERSHIP_REQUIRED`、`CSRF_INVALID`、`SELF_REVIEW_FORBIDDEN` 之一。

`details` 只允许白名单字段（`required_permission`、`reason`、`errors`、`current_revision`、`expected_revision`、`field`、`block_type`、`schema_version`、`media_type`、`max_bytes`）；校验错误仅保留 `loc/msg/type`，禁止回显原始输入、SQL 或内部对象。

### 10.3 端点与权限

管理端：

| API | 方法 | 路径 | 权限 | 工作流 |
| --- | --- | --- | --- | --- |
| API-001 | POST | `/api/v1/auth/login` | public | WF-001 |
| API-002 | POST | `/api/v1/auth/logout` | authenticated | WF-001 |
| API-003 | GET | `/api/v1/auth/me` | authenticated | WF-001 |
| API-004 | GET | `/api/v1/site` | site.read | WF-003 |
| API-005 | PATCH | `/api/v1/site` | site.manage | WF-003 |
| API-006 | GET | `/api/v1/navigation` | site.read | WF-003 |
| API-007 | PUT | `/api/v1/navigation` | site.manage | WF-003 |
| API-008 | GET | `/api/v1/channels` | channel.read | WF-004 |
| API-009 | POST | `/api/v1/channels` | channel.manage | WF-004 |
| API-010 | GET | `/api/v1/channels/{channel_id}` | channel.read | WF-004 |
| API-011 | PATCH | `/api/v1/channels/{channel_id}` | channel.manage | WF-004 |
| API-012 | DELETE | `/api/v1/channels/{channel_id}` | channel.manage | WF-004 |
| API-013 | POST | `/api/v1/channels/{channel_id}/move` | channel.manage | WF-004 |
| API-014 | GET | `/api/v1/pages` | content.read | WF-005 |
| API-015 | POST | `/api/v1/pages` | content.write | WF-005 |
| API-016 | GET | `/api/v1/pages/{page_id}` | content.read | WF-005 |
| API-017 | PATCH | `/api/v1/pages/{page_id}` | content.write | WF-005 |
| API-018 | DELETE | `/api/v1/pages/{page_id}` | content.write | WF-005 |
| API-019 | PUT | `/api/v1/pages/{page_id}/blocks` | content.write | WF-005 / WF-014 |
| API-020 | POST | `/api/v1/pages/{page_id}/submit-review` | content.write | WF-008 |
| API-021 | POST | `/api/v1/pages/{page_id}/approve` | content.review | WF-008 |
| API-022 | POST | `/api/v1/pages/{page_id}/reject` | content.review | WF-008 |
| API-059 | POST | `/api/v1/pages/{page_id}/withdraw` | content.write | WF-008 |
| API-023 | POST | `/api/v1/pages/{page_id}/unpublish` | content.publish | WF-011 |
| API-024 | POST | `/api/v1/pages/{page_id}/preview` | content.read | WF-009 |
| API-025 | GET | `/api/v1/articles` | content.read | WF-006 |
| API-026 | POST | `/api/v1/articles` | content.write | WF-006 |
| API-027 | GET | `/api/v1/articles/{article_id}` | content.read | WF-006 |
| API-028 | PATCH | `/api/v1/articles/{article_id}` | content.write | WF-006 |
| API-029 | DELETE | `/api/v1/articles/{article_id}` | content.write | WF-006 |
| API-030 | POST | `/api/v1/articles/{article_id}/submit-review` | content.write | WF-008 |
| API-031 | POST | `/api/v1/articles/{article_id}/approve` | content.review | WF-008 |
| API-032 | POST | `/api/v1/articles/{article_id}/reject` | content.review | WF-008 |
| API-060 | POST | `/api/v1/articles/{article_id}/withdraw` | content.write | WF-008 |
| API-033 | POST | `/api/v1/articles/{article_id}/unpublish` | content.publish | WF-011 |
| API-034 | POST | `/api/v1/articles/{article_id}/preview` | content.read | WF-009 |
| API-035 | GET | `/api/v1/tags` | content.read | WF-006 |
| API-036 | POST | `/api/v1/tags` | tag.manage | WF-006 |
| API-037 | PATCH | `/api/v1/tags/{tag_id}` | tag.manage | WF-006 |
| API-038 | DELETE | `/api/v1/tags/{tag_id}` | tag.manage | WF-006 |
| API-039 | GET | `/api/v1/media` | media.read | WF-007 |
| API-040 | POST | `/api/v1/media` | media.write | WF-007 |
| API-041 | GET | `/api/v1/media/{media_id}` | media.read | WF-007 |
| API-042 | PATCH | `/api/v1/media/{media_id}` | media.write | WF-007 |
| API-043 | DELETE | `/api/v1/media/{media_id}` | media.write | WF-007 |
| API-044 | GET | `/api/v1/blocks/schemas` | block.read | WF-014 |
| API-045 | GET | `/api/v1/blocks/schemas/{block_type}` | block.read | WF-014 |
| API-046 | GET | `/api/v1/publishing/releases` | publish.read | WF-010 |
| API-047 | POST | `/api/v1/publishing/releases` | publish.manage | WF-010 |
| API-048 | GET | `/api/v1/publishing/releases/{release_id}` | publish.read | WF-010 |
| API-061 | POST | `/api/v1/publishing/releases/{release_id}/retry` | publish.manage | WF-010 |
| API-049 | POST | `/api/v1/publishing/rollback` | publish.manage | WF-012 |

公开端与系统：

| API | 方法 | 路径 | 认证 | 工作流 |
| --- | --- | --- | --- | --- |
| API-050 | GET | `/public/v1/site` | 无 | WF-013 / WF-016 |
| API-051 | GET | `/public/v1/channels` | 无 | WF-013 |
| API-052 | GET | `/public/v1/pages/{slug}` | 无 | WF-013 / WF-016 |
| API-053 | GET | `/public/v1/articles` | 无 | WF-013 |
| API-054 | GET | `/public/v1/articles/{slug}` | 无 | WF-013 / WF-016 |
| API-055 | GET | `/public/v1/sitemap` | 无 | WF-017 |
| API-056 | GET | `/public/v1/robots` | 无 | WF-017 |
| API-057 | GET | `/public/v1/redirects` | 无 | WF-017 |
| API-062 | GET | `/preview/{resource_type}/{resource_id}` | 无（`X-Preview-Token`） | WF-009 |
| API-058 | GET | `/healthz` | 无 | WF-015 |

公开端只返回当前线上快照数据：未发布、已下线或不存在均返回 404，响应不泄露草稿内容。

## 11. 追踪链

### 11.1 编号规则

| 前缀 | 含义 | 示例 |
| --- | --- | --- |
| `F` | 功能域 | F-001 认证与会话 |
| `WF` | 业务流程 | WF-008 内容提交审核与审批 |
| `SM` | 状态机 | SM-001 内容状态机 |
| `CMP` | 组件/模块 | CMP-013 内容状态流转引擎 |
| `API` | 契约操作 | API-021 审核通过页面 |
| `AC` | 可验收标准 | AC-002 四角色权限矩阵 |

链路：`F → WF → SM（状态型流程必填，非状态型流程须给出理由码）→ CMP → API → AC → 测试`。机器可读版本为 `docs/traceability.json`，其中 API 的方法、路径、operationId、权限必须与契约逐项一致。

编号至少 3 位数字（`API-001`）；超过 999 后自然扩展为 4 位（`API-1000`），契约与追踪链检查的正则已按 `\d{3,}` 支持扩容，不再依赖固定字符串长度。

### 11.2 功能清单

| F | 功能 | 里程碑 | 工作流 | 验收标准 |
| --- | --- | --- | --- | --- |
| F-001 | 认证与会话 | M1 | WF-001 | AC-001、AC-006、AC-007、AC-034 |
| F-002 | 角色与权限控制 | M1 | WF-002 | AC-001、AC-002、AC-003 |
| F-003 | 站点配置与导航 | M1 | WF-003 | AC-002、AC-018、AC-028 |
| F-004 | 两级频道树 | M1 | WF-004 | AC-009、AC-020、AC-030 |
| F-005 | 页面与区块装配 | M2 | WF-005、WF-014 | AC-008、AC-010、AC-011、AC-031 |
| F-006 | 文章与标签 | M2 | WF-006 | AC-004、AC-010、AC-011、AC-024、AC-029、AC-031 |
| F-007 | 媒体库 | M2 | WF-007 | AC-005、AC-024、AC-031 |
| F-008 | 内容审核流转 | M2 | WF-008 | AC-002、AC-012 |
| F-009 | 内容预览 | M3 | WF-009 | AC-013 |
| F-010 | 发布、下线与回滚 | M3 | WF-010、WF-011、WF-012 | AC-014、AC-015、AC-016、AC-017 |
| F-011 | SEO、sitemap 与重定向 | M3 | WF-016、WF-017 | AC-018、AC-019、AC-020、AC-021 |
| F-012 | 公开内容读取（SSG） | M3 | WF-013 | AC-016、AC-018、AC-021、AC-032、AC-033 |
| F-013 | 质量门禁与运行探针 | M0 | WF-015 | AC-022、AC-023、AC-025、AC-026、AC-027 |

### 11.3 工作流清单

| WF | 流程 | 所属 F | 状态机 / 无状态机理由 | 组件 | API |
| --- | --- | --- | --- | --- | --- |
| WF-001 | 登录、登出与会话校验 | F-001 | SM-004 | CMP-001、CMP-002 | API-001~003 |
| WF-002 | 管理操作权限校验（横切） | F-002 | `CROSS_CUTTING_GUARD` | CMP-002 | 全部受保护端点 |
| WF-003 | 站点配置与导航维护 | F-003 | `CONFIG_CRUD` | CMP-003、CMP-004、CMP-002 | API-004~007 |
| WF-004 | 频道树维护 | F-004 | `TAXONOMY_CRUD` | CMP-005、CMP-018、CMP-002 | API-008~013 |
| WF-005 | 页面区块编辑与保存 | F-005 | SM-001 | CMP-006、CMP-007、CMP-002 | API-014~019 |
| WF-006 | 文章创作与标签管理 | F-006 | SM-001 | CMP-009、CMP-008、CMP-010、CMP-002 | API-025~029、API-035~038 |
| WF-007 | 媒体上传与校验 | F-007 | SM-005 | CMP-011、CMP-012、CMP-002 | API-039~043 |
| WF-008 | 内容提交审核与审批 | F-008 | SM-001 | CMP-013、CMP-002 | API-020~022、API-030~032、API-059、API-060 |
| WF-009 | 预览链接生成与访问 | F-009 | SM-003 | CMP-014、CMP-002 | API-024、API-034 |
| WF-010 | 发布批次执行 | F-010 | SM-001、SM-002 | CMP-015、CMP-016、CMP-013、CMP-002 | API-046~048、API-061 |
| WF-011 | 内容下线 | F-010 | SM-001、SM-002 | CMP-013、CMP-015、CMP-016、CMP-002 | API-023、API-033 |
| WF-012 | 发布回滚 | F-010 | SM-002 | CMP-015、CMP-016、CMP-002 | API-049 |
| WF-013 | 公开站点内容读取 | F-012 | `READ_MODEL` | CMP-019 | API-050~054 |
| WF-014 | 区块 schema 读取与保存校验 | F-005 | `SCHEMA_READ` | CMP-007 | API-019、API-044、API-045 |
| WF-015 | 系统健康检查 | F-013 | `HEALTH_PROBE` | CMP-020 | API-058 |
| WF-016 | SEO 元数据与结构化数据生成 | F-011 | `READ_MODEL` | CMP-017 | API-050、API-052、API-054 |
| WF-017 | sitemap、robots 与 301 重定向 | F-011 | `READ_MODEL` | CMP-018 | API-055~057 |

#### 11.3.1 无状态机工作流的理由码

状态型流程必须绑定 SM；非状态型流程必须在 `docs/traceability.json` 中给出 `no_state_machine_reason: {code, note}`，且不能同时声明状态机。检查脚本不再接受“空的 state_machines 数组”，理由码必须是下列固定集合之一，`note` 必须非空。

| 理由码 | 含义 | 使用的工作流 |
| --- | --- | --- |
| `CROSS_CUTTING_GUARD` | 横切权限/安全校验，自身不维护资源状态 | WF-002 |
| `CONFIG_CRUD` | 配置类资源直接 CRUD，无审核发布状态 | WF-003 |
| `TAXONOMY_CRUD` | 分类/频道等结构性资源，只有启用停用字段 | WF-004 |
| `READ_MODEL` | 只消费发布快照或派生数据，不产生状态迁移 | WF-013、WF-016、WF-017 |
| `SCHEMA_READ` | 同步校验与 schema 读取，无生命周期 | WF-014 |
| `HEALTH_PROBE` | 无状态运行探针 | WF-015 |


### 11.4 组件清单

| CMP | 组件 | 代码位置 | 参与工作流 |
| --- | --- | --- | --- |
| CMP-001 | 认证会话与密码校验 | `backend/app/security/` | WF-001 |
| CMP-002 | RBAC 权限守卫与站点隔离 | `backend/app/security/` | WF-001~012 |
| CMP-003 | 站点配置 | `backend/app/cms/content/` | WF-003 |
| CMP-004 | 主导航 | `backend/app/cms/content/` | WF-003 |
| CMP-005 | 两级频道树 | `backend/app/cms/content/` | WF-004 |
| CMP-006 | 页面聚合与区块装配 | `backend/app/cms/content/` | WF-005 |
| CMP-007 | 区块注册表与 schema 校验 | `backend/app/cms/composition/` | WF-005、WF-014 |
| CMP-008 | 富文本白名单清洗 | `backend/app/cms/content/` | WF-006 |
| CMP-009 | 文章编辑与修订 | `backend/app/cms/content/` | WF-006 |
| CMP-010 | 标签管理 | `backend/app/cms/content/` | WF-006 |
| CMP-011 | 媒体元数据与引用 | `backend/app/cms/media/` | WF-007 |
| CMP-012 | 媒体 magic number 校验 | `backend/app/cms/media/` | WF-007 |
| CMP-013 | 内容状态流转引擎 | `backend/app/cms/publishing/` | WF-008、WF-010、WF-011 |
| CMP-014 | 预览令牌签发 | `backend/app/cms/publishing/` | WF-009 |
| CMP-015 | 发布快照构建 | `backend/app/cms/publishing/` | WF-010~012 |
| CMP-016 | outbox/job_runs 租约 Worker | `backend/app/cms/publishing/` | WF-010~012 |
| CMP-017 | SEO 与 JSON-LD 生成 | `backend/app/cms/publishing/` | WF-016 |
| CMP-018 | sitemap/robots/301 生成 | `backend/app/cms/publishing/` | WF-004、WF-017 |
| CMP-019 | 公开读取模型 | `backend/app/cms/publishing/` | WF-013 |
| CMP-020 | 健康探针 | `backend/app/api/` | WF-015 |

### 11.5 验收标准

| AC | 优先级 | 验收标准 | 验证方式 | 测试状态 |
| --- | --- | --- | --- | --- |
| AC-001 | P0 | 未认证访问管理端统一 401，不泄露资源存在性 | 集成测试 | 计划 M1 |
| AC-002 | P0 | 四角色权限矩阵生效，越权 403 且给出 required_permission | 参数化测试 | 计划 M1 |
| AC-003 | P0 | 跨 site_id 不可读写，查询强制站点过滤 | 集成+仓储测试 | 计划 M1 |
| AC-004 | P0 | 富文本 XSS 白名单清洗，危险标签/属性/URL 被移除 | 单元+集成 | 计划 M2 |
| AC-005 | P0 | 上传 magic number、大小、文件名与 SVG/PDF 处理规则 | 集成测试 | 已覆盖（M1/M5） |
| AC-006 | P0 | 管理端写操作 CSRF 缺失/错误返回 403；登录校验 Origin | 集成测试 | 计划 M1 |
| AC-007 | P0 | 登录安全：会话轮换、Secure/HttpOnly/SameSite、限速与密码哈希 | 集成测试 | 计划 M1 |
| AC-008 | P1 | 区块协议（type/version/config/slots）校验 | 单元+集成测试 | 已覆盖（M2） |
| AC-009 | P1 | 频道最多两级、无循环、移动校验 | 集成测试 | 计划 M1 |
| AC-010 | P1 | slug 格式、保留字、全站唯一与 301 | 集成测试 | 计划 M1 |
| AC-011 | P1 | 所有可并发修改资源使用 revision，过期返回 409 | 契约测试 + 集成测试 | 计划 M2 |
| AC-012 | P1 | 状态机合法/非法迁移、作者不能自审、撤回待审有端点 | 参数化测试 | 已覆盖（M3） |
| AC-013 | P1 | 预览令牌授权、过期、noindex、不进 sitemap | 集成测试 | 已覆盖（M3） |
| AC-014 | P0 | 发布事务写 outbox；必填幂等键 24 小时内复用批次 | 集成测试 | 已覆盖（M3） |
| AC-015 | P0 | 发布失败不破坏线上；租约接管幂等；失败批次可重试 | 故障注入 | 已覆盖（M5） |
| AC-016 | P1 | 下线后公开 404、sitemap 移除、快照保留 | 集成测试 | 已覆盖（M3/M4） |
| AC-017 | P1 | 回滚生成新批次且线上与目标快照一致；必填幂等键防重复回滚 | 集成测试 | 已覆盖（M3） |
| AC-018 | P1 | SEO 回退、70/300 截断、canonical 绝对地址与 noindex | 快照测试 | 已覆盖（M2/M5） |
| AC-019 | P1 | sitemap 仅含已发布内容；robots 行与 Disallow 规则正确 | 集成测试 | 已覆盖（M4/M5） |
| AC-020 | P1 | slug/频道/标签变更生成 301 且无链式跳转 | 集成测试 | 页面/文章部分覆盖，M5 收口其余路径 |
| AC-021 | P1 | Organization/Article JSON-LD 结构合法 | JSON Schema 校验 | 已覆盖（M2/M5） |
| AC-022 | P1 | 统一错误格式、request_id、details 白名单、500 不泄露 | pytest | 已覆盖（JUnit 对账） |
| AC-023 | P0 | 契约锁、契约覆盖与追踪链完整 | CI 脚本 | CI 门禁（脚本） |
| AC-024 | P1 | 已发布内容与引用媒体删除保护 | 集成测试 | 已覆盖（M1/M2） |
| AC-025 | P1 | 健康探针可用且不依赖数据库 | pytest | 已覆盖（JUnit 对账） |
| AC-026 | P1 | 分页边界与统一列表结构 | 集成测试 | 计划 M1 |
| AC-027 | P0 | CI 覆盖率硬门禁：行/分支各 ≥ 80% | coverage.json + CI 脚本 | CI 门禁（脚本） |
| AC-028 | P1 | 站点配置与导航：revision、两级、URL 白名单与发布生效 | 集成测试 | 已覆盖（M1/M5） |
| AC-029 | P1 | 标签 CRUD、名称/slug 唯一、删除解除关联与 301 | 集成测试 | 部分覆盖，M5 收口 |
| AC-030 | P1 | 频道排序、move 唯一入口、仅空频道可删、disabled 不可见 | 集成测试 | 部分覆盖，M5 收口 |
| AC-031 | P1 | 基础 CRUD 成功路径与统一列表结构 | 集成测试 | 计划 M1/M2 |
| AC-032 | P1 | 草稿与未发布内容公开不可见 | 集成测试 | 计划 M3 |
| AC-033 | P1 | 公开端未知区块跳过并告警，页面仍 200 | 集成测试 | 已覆盖（M2/M5） |
| AC-034 | P0 | 生产安全默认值与 CORS 凭证限制 | pytest 配置测试 | 已覆盖（JUnit 对账） |

测试状态语义：

- `covered`：`tests` 必须列出 pytest nodeid；检查脚本会在 JUnit 报告中找到同名 testcase，且只有实际执行为 passed（未被 skip/failure/error 命中）才通过。
- `gate`：`tests` 列出仓库门禁脚本（`scripts/*.py`），脚本必须存在且出现在 `.github/workflows/ci.yml` 的执行步骤中；它证明流程被执行，不冒充单元测试覆盖。
- `planned`：尚未实现，允许 `tests` 为空；落地后必须转为 `covered` 或 `gate`。


### 11.6 变更流程

新增或修改功能时按以下顺序执行，缺一步 CI 都会拦截：

1. 更新本文档的 F/WF/SM/CMP/AC（涉及业务规则时同步更新第 5~9 章）。
2. 修改 `contracts/openapi.yaml`：新增操作必须带唯一 `x-trace-id`、`x-required-permission`、标签、成功响应 schema 与统一错误响应。
3. 执行 `make openapi` 重新生成 `contracts/openapi.lock.json`。
4. 更新 `docs/traceability.json`：新增 API 记录与上下游引用；状态迁移补充到 SM。
5. 运行 `make check`，确认 lint、类型、pytest、行/分支覆盖率（各 ≥ 80%）、契约覆盖与追踪链全部通过；`make test` 会生成 `reports/junit.xml` 供追踪链对账。
6. 修改契约或规格时同步更新受影响的测试；`covered` 的 AC 必须绑定 JUnit 中实际执行通过的 pytest nodeid，`gate` 的 AC 必须指向 CI 中真实执行的脚本。

### 11.7 契约覆盖检查的范围（M0）

当前 `scripts/check_contract.py` 是**契约覆盖检查**，包含：

1. 源契约通过 OpenAPI 规范校验；
2. `openapi.lock.json` 与源契约逐字节一致；
3. 每个操作具备唯一 `operationId`、`x-trace-id`、已声明的权限、tags、成功响应 schema 与统一错误响应；
4. 管理端写操作声明 CSRF，公开操作不要求认证；
5. 静态 schema 约束：所有可并发修改资源暴露 `revision`、更新请求 required `revision`、每个端点声明适用业务错误码、`NavItem.url`/SEO URL 协议白名单、`createRelease`/`rollback` 的 `Idempotency-Key` 必填；
6. FastAPI 运行时暴露的 **path/method** 全部已被契约覆盖。

它**不是**零漂移检查：目前不比较运行时与契约的字段级 schema、状态码或前端生成类型。M0 没有前端代码，因此该部分不适用。M2 前端接入后，在 CI 增加“由 `openapi.lock.json` 生成 TypeScript 类型 → `git diff --exit-code`”的零漂移门禁，并补齐已实现端点的字段级契约测试；在此之前，本门禁统一称为“契约覆盖检查”，不得表述为零漂移。

### 11.8 三级门禁与落地阶段

| 层级 | 触发 | 门禁内容 | 落地阶段 |
| --- | --- | --- | --- |
| PR premerge | 每个 PR / push main | ruff、mypy、pytest + JUnit（禁止跳过用例）、行/分支覆盖各 ≥ 80%、契约覆盖检查、追踪链检查 | M0（本次） |
| PR premerge（数据层） | 涉及模型/迁移的 PR | MySQL 8 service container：`alembic upgrade head` → `downgrade base` → `upgrade head` 往返；迁移 autogenerate 空 diff；真实 MySQL 集成测试 | M1 首个业务 PR 前 |
| nightly | 每日定时 | 全量测试、MySQL 迁移往返、依赖漏洞扫描、覆盖率趋势、慢测与发布链路冒烟 | M1 起 |
| 前端 premerge | M2 起的前端 PR | vue-tsc / ESLint / 前端单测；由契约生成类型并校验零漂移 | M2 |
| 视觉回归 | 关键页面/区块变更 | Playwright 截图对比（公开站点与管理端核心页） | M3 |
| 核心 E2E | 合并前或 nightly | 登录 → 创建页面/文章 → 审核 → 发布 → 公开读取 → 回滚；预览与 301 | M3 |
| 发布门禁 | 上线前 | 备份/恢复演练、性能预算、安全响应头与依赖审计 | M4 |
| M5 收口 | M1–M4 增量门禁启用后 | required check 全部启用并纳入分支保护；`docs/security-ac.md` P0/P1 项有执行证据并关闭；门禁证据按 `docs/acceptance-tests.md` 约定归档 | M5 |

M0 先固化门禁定义与 PR 级实现；M1 首个业务 PR 前必须补齐真实 MySQL 迁移往返与 nightly；前端门禁随 M2 前端代码落地，视觉回归与核心 E2E 随 M3 发布链路落地。


## 12. 非功能需求

| 维度 | 目标 |
| --- | --- |
| 性能 | 公开端读取 p95 ≤ 100 ms（单实例、缓存命中）；管理端普通接口 p95 ≤ 300 ms；500 页规模站点发布构建 ≤ 120 s。 |
| 可用性 | 公开站点目标 99.9%；发布失败不影响当前线上版本；回滚切换在秒级完成。 |
| 数据 | MySQL 8.0+、InnoDB、`utf8mb4`、UTC；每日全量备份 + binlog，RPO ≤ 15 分钟，RTO ≤ 2 小时。 |
| 扩展性 | 所有业务表预留 `site_id`；媒体存储与发布产物通过接口抽象，可切换对象存储/CDN。 |
| 可观测性 | 日志包含 `request_id`、用户、路径、耗时；发布任务记录 lease/重试/耗时；`/healthz` 不依赖数据库。 |
| 可访问性 | 公开站点以 WCAG 2.1 AA 为目标；图片 alt 必填提示；键盘可操作的管理端组件。 |
| 浏览器 | 管理端支持最近两个版本的 Chrome/Edge/Safari/Firefox；公开站点响应式，移动端优先。 |
| 测试 | 行覆盖与分支覆盖各 ≥ 80% 为 PR 硬门禁；`covered` AC 必须由 JUnit 实际执行记录对账；契约覆盖与追踪链为强制门禁；M3 增加发布链路 E2E。 |
| 合规 | 审计日志保留 180 天；不采集访客个人数据（首版无表单/会员）。 |

## 13. 里程碑

| 里程碑 | 范围 | 退出条件 |
| --- | --- | --- |
| M0 | 范围与契约冻结、仓库脚手架、CI 门禁骨架 | PR 合并；CI 全绿；契约锁与追踪链初版完整（本次交付）。 |
| M1 | 后端基础：认证/RBAC、站点/频道/页面/文章/标签/媒体模型与 CRUD、迁移、单元与集成测试 | 管理端核心 API 按契约可用；P0 安全 AC 通过；覆盖率 ≥ 80%。 |
| M2 | 管理端前端：登录、内容列表、区块编辑器、文章编辑器、媒体库 | Vue 3 管理端对接 M1 API；区块编辑与预览可用。 |
| M3 | 发布与公开站点：outbox Worker、SSG、预览、SEO、sitemap/robots/301 | 发布/下线/回滚 E2E 通过；SEO 与预览 AC 通过。 |
| M4 | 上线加固：可观测性、限速、备份演练、性能压测、CDN/存储切换预案 | 上线检查清单通过。 |
| M5 | 门禁补齐与安全验收：M1–M4 期间新增的增量门禁（nightly、核心 E2E、发布演练等）在对应里程碑启用后，由 M5 统一收口；`quality`、`contract`、`web`、`secret_scan`、`dependency_audit`、`mysql-migrations` 与 `ci-gate` 已在 M0 落地 | 所有 required check 在 M5 前全部启用并纳入分支保护，不允许长期以 `not_run` 或“未启用”状态存在；`docs/security-ac.md` 的 P0/P1 项全部有执行证据并关闭；门禁证据按 `docs/acceptance-tests.md` 的证据约定归档；required check 全绿、P0/P1 安全 AC 无未关闭项、证据可追溯。 |

## 14. 假设与已拍板默认值

以下事项在方案中没有相反约束，M0 按此默认执行；如后续调整，需要同步契约与追踪链。

| 编号 | 假设/默认值 |
| --- | --- |
| A-01 | 首版单站点：`site_id` 全表预留，当前站点由部署配置固定，无站点切换 UI。 |
| A-02 | 用户管理在 M1 通过初始化脚本/CLI 创建管理员，MVP 不提供用户 CRUD API；角色固定四种。 |
| A-03 | 文章正文存储为服务端清洗后的 HTML，不使用任意 JSON AST。 |
| A-04 | 页面与文章共享站点内 slug 命名空间；频道 slug 同级唯一；标签 slug 独立唯一。 |
| A-05 | 媒体存储先本地目录，通过存储接口抽象，后续可切对象存储与 CDN。 |
| A-06 | 发布产物先写本地目录并原子切换 `current` 指针；Worker 与 API 同一代码库，可独立进程部署。 |
| A-07 | 预览页由独立预览渲染层消费草稿数据，预览 URL 由后端签发；M3 实现。 |
| A-08 | M0 只实现 `/healthz`；其余端点为契约设计，M1-M3 按里程碑实现。 |
| A-09 | 数据库统一 MySQL 8.0+，开发机可用 Docker 启动；测试不依赖真实 MySQL 连接。 |
| A-10 | 源契约使用 OpenAPI 3.0.3；FastAPI 运行时生成 3.1 文档，仅做路径/方法覆盖校验，不逐字节比对。 |
| A-11 | 一次发布包含触发时所有 `approved` 内容，不支持按内容勾选发布。 |
| A-12 | 站点配置、导航、SEO 修改不立即上线，随下一次发布批次生效。 |
| A-13 | 301 重定向由系统自动登记，不提供手工任意重定向录入。 |
| A-14 | 首版不支持定时发布与预约下线。 |
| A-15 | 审计日志保留 180 天；日志中不记录密码、会话令牌与完整上传内容。 |
| A-16 | 所有可并发修改资源统一使用 `revision` 乐观锁；不采用 ETag/If-Match 双轨方案。 |
| A-17 | 创建发布与回滚必须携带 `Idempotency-Key`；无键请求返回 422，不承诺幂等。 |
| A-18 | 频道元数据 PATCH 不接收父节点与排序，`/channels/{id}/move` 是唯一树结构调整入口。 |
| A-19 | GitHub Actions 在 M0 已固定到 commit SHA；gitleaks 与 pip-audit 安排在 M1 前加入 CI。 |

## 15. 待确认事项（不阻塞 M1）

- CDN 与对象存储供应商的选择（M3 前决定，接口已预留）。
- 发布结果是否需要邮件/IM 通知（M4 可加，不进入 M0 契约）。
- 管理端是否需要多标签页编辑与草稿自动保存（M2 交互评审决定）。
- 是否开放站点级自定义代码（首版明确禁止，若开放需重新做安全评审与契约扩展）。

# cms-site M0 数据模型设计

- 状态：M0 设计基线，供 M1 Alembic 迁移和领域实现使用
- 数据库：MySQL 8.0+ / InnoDB / `utf8mb4`
- 契约基线：`contracts/openapi.yaml` 与 `docs/spec.md`（PR #1）
- 范围：单站点企业官网 CMS；数据表预留 `site_id`，但首版不提供站点切换 UI
- 不变式：页面和文章均采用“资源头 + 不可变修订 + 发布快照”；首版禁用自定义 HTML/JS

本文只定义数据结构和一致性规则，不修改 OpenAPI 契约。契约与模型之间的待协调项列在第 11 节。

## 1. 建模原则

### 1.1 通用字段与类型

| 语义 | MySQL 类型 | 规则 |
| --- | --- | --- |
| UUID 主键/外键 | `BINARY(16)` | 应用生成 UUIDv7；API 序列化为标准 UUID 字符串，避免 `CHAR(36)` 的索引膨胀 |
| 站点标识 | `BINARY(16) NOT NULL` | 所有站点业务数据必须带 `site_id` |
| 业务主键 | `(site_id, id)` | 站点表业务行使用复合主键；外键同样使用 `(site_id, parent_id)` 复合关系，数据库层阻断跨站点关联 |
| 版本号 | `BIGINT UNSIGNED NOT NULL` | 乐观锁和发布指针 CAS；不得依赖客户端时间 |
| 内容修订号 | `BIGINT UNSIGNED NOT NULL` | 每次保存内容新建不可变修订并递增；从 1 开始 |
| 时间 | `DATETIME(6)` | 统一 UTC；应用写入 UTC，不使用数据库会话本地时区 |
| 摘要/哈希 | `BINARY(32)` | SHA-256 原始 32 字节；API 输出时转小写 64 位十六进制 |
| slug/path/domain | `VARCHAR ... CHARACTER SET ascii COLLATE ascii_bin` | 契约要求小写 ASCII；数据库按字节精确比较 |
| 枚举 | `VARCHAR(32) + CHECK` | 比 MySQL `ENUM` 更易扩展；服务层仍必须校验合法迁移 |
| JSON | MySQL `JSON` | 仅存受控协议或快照；写入前必须经 JSON Schema/领域校验 |
| 布尔 | `TINYINT(1) NOT NULL` | 由 SQLAlchemy 映射为布尔值 |

### 1.2 站点隔离

1. 除全局身份表 `users` 外，所有业务表都必须包含非空 `site_id`；`sites.id` 本身就是站点标识，不重复增加同义列。
2. 站点业务表的复合外键统一使用 `(site_id, <parent_id>)`，禁止仅按资源 UUID 建立父子关系。
3. 仓储层所有 `SELECT`、`UPDATE`、`DELETE` 必须显式带 `site_id`；禁止先按 ID 查出再在 Python 中比较站点。
4. 跨站点资源统一表现为 `404 NOT_FOUND`，不能通过错误内容或耗时泄露资源存在性。
5. 唯一约束均以 `site_id` 为第一列，例如 `UNIQUE (site_id, slug)`；首版单站点也不得省略。

### 1.3 软删除与保留

| 对象 | 删除策略 |
| --- | --- |
| 页面、文章、频道、标签、媒体 | 使用 `deleted_at` 软删除；正常查询强制 `deleted_at IS NULL` |
| 页面/文章修订、发布批次、发布产物、发布快照 | 不可修改、不可软删除；按发布保留策略保留 |
| 会话、预览令牌、幂等键 | 先进入撤销/过期状态，再由保留任务物理清理 |
| outbox、job_runs、审计日志 | 不随业务对象删除；按审计及运行保留策略归档或清理 |
| 媒体二进制 | 仅在媒体未被任何草稿/线上发布快照引用且已软删除后，异步清理存储对象 |

已进入任何成功发布快照的页面、文章和媒体不得直接硬删除。页面/文章必须先下线，媒体必须解除草稿引用并确认历史发布允许清理；引用关系由 `media_references` 明确保存。

### 1.4 版本分工

| 字段 | 用途 |
| --- | --- |
| `revision` / `revision_number` | 内容保存次数和 API 乐观锁；每次内容变更创建新修订 |
| `version` | 非内容资源或聚合头的 CAS 版本，例如站点、导航文档、频道、发布指针 |
| `release.base_slot_version` | 创建发布时读取的发布指针版本，用于阻止旧构建覆盖新发布 |
| `job_runs.lease_generation` | Worker 租约代际；旧 Worker 丢失租约后不得写回 |

修订一旦写入不可更新。页面/文章资源头只更新 `current_revision_id`、状态、审核字段和发布时间，不覆盖历史修订。

## 2. 表清单

| 组件 | 表 | 作用 | 站点隔离 |
| --- | --- | --- | --- |
| 身份 | `users` | 全局登录身份 | 否，全局身份表 |
| 身份 | `site_memberships` | 用户在站点内的角色与启用状态 | 是 |
| 身份 | `sessions` | 管理端会话与 CSRF 摘要 | 是 |
| cms_content | `sites` | 站点配置和域名 | 自身为站点根 |
| cms_content | `site_navigation_revisions` | 不可变导航文档 | 是 |
| cms_content | `channels` | 最多两级频道树 | 是 |
| cms_content | `pages` | 页面资源头与状态 | 是 |
| cms_content | `articles` | 文章资源头与状态 | 是 |
| cms_content | `tags` | 标签 | 是 |
| cms_content | `article_revision_tags` | 文章修订与标签的不可变关联 | 是 |
| cms_content | `content_path_registry` | 页面/文章共享 URL 命名空间和当前路径 | 是 |
| cms_composition | `page_revisions` | 页面元数据、SEO 与区块树的不可变修订 | 是 |
| cms_media | `media` | 媒体元数据与存储对象 | 是 |
| cms_media | `media_references` | 修订/发布快照对媒体的引用 | 是 |
| cms_publishing | `releases` | 发布批次与不可变快照清单 | 是 |
| cms_publishing | `release_items` | 一次发布冻结的页面/文章修订 | 是 |
| cms_publishing | `release_artifacts` | 发布产物文件及哈希 | 是 |
| cms_publishing | `publish_slots` | 当前线上发布指针与 CAS 版本 | 是 |
| cms_publishing | `redirects` | 自动登记的 301 | 是 |
| cms_publishing | `preview_tokens` | 草稿预览令牌 | 是 |
| cms_publishing | `idempotency_keys` | 发布及其他写命令幂等记录 | 是 |
| 异步 | `outbox_events` | 与业务事务同提交的事件 | 是 |
| 异步 | `job_runs` | 租约、重试和资源版本任务 | 是 |
| 运行时 | `shared_rate_limits` | 多 API worker 共享固定窗口限流 | 是 |
| 运行时 | `shared_public_cache` | 多 API worker 共享公开读取缓存 | 是 |
| 审计 | `audit_logs` | 登录、权限、状态与发布审计 | 是 |

## 3. 身份与站点

### 3.1 `users`

全局身份表，不按站点复制账号。

| 字段 | 类型 | 约束/说明 |
| --- | --- | --- |
| `id` | `BINARY(16)` | 主键 |
| `email` | `VARCHAR(254)` | 保存规范化小写值；全局唯一 |
| `password_hash` | `VARCHAR(255)` | Argon2id；禁止明文、MD5、SHA1 |
| `display_name` | `VARCHAR(100)` | 非空 |
| `is_active` | `TINYINT(1)` | 默认 1；禁用后撤销全部会话 |
| `created_at`/`updated_at` | `DATETIME(6)` | UTC |
| `deleted_at` | `DATETIME(6) NULL` | 软删除；不得删除仍被审计引用的人员资料 |

索引：`UNIQUE (email)`。

### 3.2 `site_memberships`

| 字段 | 类型 | 约束/说明 |
| --- | --- | --- |
| `site_id` | `BINARY(16)` | 站点外键 |
| `id` | `BINARY(16)` | 主键组成部分 |
| `user_id` | `BINARY(16)` | `users.id` 外键 |
| `role` | `VARCHAR(32)` | `admin/editor/author/reviewer` |
| `is_active` | `TINYINT(1)` | 默认 1 |
| `version` | `BIGINT UNSIGNED` | 角色或状态变化递增 |
| `created_at`/`updated_at` | `DATETIME(6)` | UTC |
| `deleted_at` | `DATETIME(6) NULL` | 软删除 |

约束：

- `PRIMARY KEY (site_id, id)`
- `UNIQUE (site_id, user_id)`
- `FOREIGN KEY (site_id) REFERENCES sites(id)`
- `FOREIGN KEY (user_id) REFERENCES users(id)`
- `CHECK role IN ('admin','editor','author','reviewer')`

首版每个用户在每个站点只有一个固定角色，因此权限矩阵可直接按角色判定；不建立可变的通用 RBAC 表。

### 3.3 `sessions`

| 字段 | 类型 | 约束/说明 |
| --- | --- | --- |
| `site_id`/`id` | `BINARY(16)` | 复合主键 |
| `membership_id` | `BINARY(16)` | 同站点成员外键 |
| `token_hash` | `BINARY(32)` | Cookie 令牌 SHA-256；全局唯一 |
| `csrf_hash` | `BINARY(32)` | CSRF 令牌 SHA-256 |
| `status` | `VARCHAR(16)` | `active/expired/revoked` |
| `issued_at` | `DATETIME(6)` | 签发时间 |
| `last_seen_at` | `DATETIME(6)` | 最近认证访问 |
| `expires_at` | `DATETIME(6)` | 绝对过期时间 |
| `revoked_at` | `DATETIME(6) NULL` | 登出或撤销时间 |
| `created_at` | `DATETIME(6)` | UTC |

约束：

- `UNIQUE (token_hash)`
- `FOREIGN KEY (site_id, membership_id) REFERENCES site_memberships(site_id, id)`
- `CHECK status IN ('active','expired','revoked')`

索引：`(site_id, membership_id, status, expires_at)`，用于撤销成员会话和保留任务。

### 3.4 `sites`

| 字段 | 类型 | 约束/说明 |
| --- | --- | --- |
| `id` | `BINARY(16)` | 主键，也是所有业务表的 `site_id` |
| `name` | `VARCHAR(120)` | 非空 |
| `domain` | `VARCHAR(255)` | 小写规范化；唯一 |
| `locale` | `VARCHAR(20)` | 首版单 locale |
| `seo_defaults` | `JSON` | 对应 OpenAPI `SeoDefaults` |
| `organization` | `JSON` | 对应 `OrganizationJsonLd` |
| `home_page_id` | `BINARY(16) NULL` | 站点首页；对应页面路径固定为 `/` |
| `current_navigation_revision_id` | `BINARY(16) NULL` | 当前导航文档 |
| `version` | `BIGINT UNSIGNED` | 配置 CAS 版本 |
| `created_at`/`updated_at` | `DATETIME(6)` | UTC |

约束：`UNIQUE (domain)`；`current_navigation_revision_id` 指向同站点导航修订，FK 在导航表创建后补建。站点配置变更只影响下一次发布，线上页面继续读取当前发布快照。

### 3.5 `site_navigation_revisions`

| 字段 | 类型 | 约束/说明 |
| --- | --- | --- |
| `site_id`/`id` | `BINARY(16)` | 复合主键 |
| `version` | `BIGINT UNSIGNED` | 导航文档版本，从 1 递增 |
| `items` | `JSON` | 最多两级、单项子节点 ≤ 30，对应 OpenAPI `Navigation.items` |
| `content_hash` | `BINARY(32)` | 规范化 JSON 的 SHA-256 |
| `created_by` | `BINARY(16)` | 同站点成员 |
| `created_at` | `DATETIME(6)` | UTC |

约束：`UNIQUE (site_id, version)`；外键 `(site_id, created_by)` 指向成员。修订不可更新。全量 `PUT /navigation` 创建新修订并更新 `sites.current_navigation_revision_id`。

## 4. cms_content

### 4.1 `channels`

| 字段 | 类型 | 约束/说明 |
| --- | --- | --- |
| `site_id`/`id` | `BINARY(16)` | 复合主键 |
| `parent_id` | `BINARY(16) NULL` | 同站点父频道；空为一级 |
| `name` | `VARCHAR(80)` | 非空 |
| `slug` | `VARCHAR(80) ASCII` | 小写连字符格式 |
| `path` | `VARCHAR(255) ASCII` | 一级为 `/slug`，二级为 `/parent/slug` |
| `description` | `VARCHAR(500) NULL` | 频道描述 |
| `sort_order` | `INT UNSIGNED` | 默认 0 |
| `status` | `VARCHAR(16)` | `enabled/disabled` |
| `version` | `BIGINT UNSIGNED` | 并发更新 CAS |
| `created_at`/`updated_at` | `DATETIME(6)` | UTC |
| `deleted_at` | `DATETIME(6) NULL` | 软删除 |

约束与索引：

- `UNIQUE (site_id, path)`；该约束同时保证根级和同级 slug 不重复。
- `INDEX (site_id, parent_id, sort_order, id)`；稳定排序。
- 自外键 `(site_id, parent_id) REFERENCES channels(site_id, id)`。
- `CHECK status IN ('enabled','disabled')`。
- 两级、无环、空频道才可删除由领域服务事务校验，不能只靠数据库 CHECK 表达递归规则。

频道移动或改名导致路径变化时，在同一事务更新当前路径登记并为旧路径写入直接 301；子树路径批量更新使用固定锁顺序并以站点为范围。

### 4.2 `pages`

| 字段 | 类型 | 约束/说明 |
| --- | --- | --- |
| `site_id`/`id` | `BINARY(16)` | 复合主键 |
| `current_revision_id` | `BINARY(16) NULL` | 当前草稿/最新修订；仅创建事务内短暂为空，提交后必须非空 |
| `status` | `VARCHAR(24)` | `draft/pending_review/approved/published/offline` |
| `revision` | `BIGINT UNSIGNED` | API 乐观锁版本，与修订号一致 |
| `owner_id` | `BINARY(16)` | 创建者/作者；作者只能编辑本人草稿 |
| `last_submitted_by` | `BINARY(16) NULL` | 最近提交审核的成员 |
| `last_submitted_at` | `DATETIME(6) NULL` | 提交时间 |
| `approved_by` | `BINARY(16) NULL` | 审核成员 |
| `approved_at` | `DATETIME(6) NULL` | 审核时间 |
| `approved_revision_id` | `BINARY(16) NULL` | 被批准的确切修订 |
| `published_revision_id` | `BINARY(16) NULL` | 当前线上快照中的修订 |
| `published_revision` | `BIGINT UNSIGNED NULL` | 与线上修订号一致，供契约展示 |
| `published_at` | `DATETIME(6) NULL` | 首次进入线上快照 |
| `created_at`/`updated_at` | `DATETIME(6)` | UTC |
| `deleted_at` | `DATETIME(6) NULL` | 软删除 |

约束与索引：

- `FOREIGN KEY (site_id, current_revision_id) REFERENCES page_revisions(site_id, id)`；在 `page_revisions` 创建后补建。
- `FOREIGN KEY (site_id, approved_revision_id) REFERENCES page_revisions(site_id, id)`。
- `FOREIGN KEY (site_id, published_revision_id) REFERENCES page_revisions(site_id, id)`。
- `INDEX (site_id, status, updated_at, id)`、`INDEX (site_id, owner_id, status)`。
- `CHECK status IN ('draft','pending_review','approved','published','offline')`。

审核四眼原则由服务层校验：执行 approve 的成员不得等于 `last_submitted_by`。页面进入 `pending_review` 后内容修订锁定；批准后 `approved_revision_id` 固定。任何内容修改都创建新修订，并使状态回到 `draft`，但 `published_revision_id` 继续指向线上旧修订。

### 4.3 `page_revisions`

| 字段 | 类型 | 约束/说明 |
| --- | --- | --- |
| `site_id`/`id` | `BINARY(16)` | 复合主键 |
| `page_id` | `BINARY(16)` | 同站点页面 |
| `revision_number` | `BIGINT UNSIGNED` | 从 1 递增 |
| `channel_id` | `BINARY(16)` | 同站点频道 |
| `title` | `VARCHAR(200)` | 非空 |
| `slug` | `VARCHAR(80) ASCII` | 页面/文章共享命名空间 |
| `blocks` | `JSON` | 有序区块树，对应 OpenAPI `Block[]` |
| `seo` | `JSON` | 对应 OpenAPI `SeoMeta` |
| `content_hash` | `BINARY(32)` | 页面语义内容哈希 |
| `created_by` | `BINARY(16)` | 同站点成员 |
| `created_at` | `DATETIME(6)` | UTC |

约束：

- `UNIQUE (site_id, page_id, revision_number)`
- `FOREIGN KEY (site_id, page_id) REFERENCES pages(site_id, id)`
- `FOREIGN KEY (site_id, channel_id) REFERENCES channels(site_id, id)`
- `FOREIGN KEY (site_id, created_by) REFERENCES site_memberships(site_id, id)`
- `CHECK JSON_LENGTH(blocks) <= 200`

`blocks` 选择 JSON 而不是一张“每个区块一行”的可变表：页面保存以一个修订为原子单位，嵌套槽位最多五级；把组件实例拆成可变父子行会引入多行删除/重建和局部提交风险。组件化通过应用内置版本化注册表、服务端 JSON Schema 校验和稳定渲染器实现，不要求区块实例成为独立可变实体。

保存页面的固定顺序：

1. 创建页面时先插入 `current_revision_id=NULL` 的资源头，再在同一事务插入首个修订并回填指针；事务外不可见该中间状态。
2. 更新页面时 `SELECT pages ... FOR UPDATE`，比较客户端 `revision`。
3. 插入新的 `page_revisions`，`revision_number = pages.revision + 1`。
4. 更新 `pages.current_revision_id`、`pages.revision`、状态与 `updated_at`。
5. 同步 `content_path_registry` 与 `media_references`。
6. 写审计；同一事务提交。

### 4.4 `articles`

| 字段 | 类型 | 约束/说明 |
| --- | --- | --- |
| `site_id`/`id` | `BINARY(16)` | 复合主键 |
| `current_revision_id` | `BINARY(16) NULL` | 当前修订；仅创建事务内短暂为空，提交后必须非空 |
| `status` | `VARCHAR(24)` | 与页面相同的 SM-001 |
| `revision` | `BIGINT UNSIGNED` | API 乐观锁版本 |
| `author_id` | `BINARY(16)` | 作者成员 |
| `last_submitted_by` | `BINARY(16) NULL` | 最近提交人 |
| `last_submitted_at` | `DATETIME(6) NULL` | 提交时间 |
| `approved_by` | `BINARY(16) NULL` | 审核成员 |
| `approved_at` | `DATETIME(6) NULL` | 审核时间 |
| `approved_revision_id` | `BINARY(16) NULL` | 被批准修订 |
| `published_revision_id` | `BINARY(16) NULL` | 线上快照修订 |
| `published_revision` | `BIGINT UNSIGNED NULL` | 线上修订号 |
| `published_at` | `DATETIME(6) NULL` | 首次线上发布时间 |
| `created_at`/`updated_at` | `DATETIME(6)` | UTC |
| `deleted_at` | `DATETIME(6) NULL` | 软删除 |

约束与索引与 `pages` 对齐；`author_id` 引用同站点成员。文章一旦有 `published_revision_id` 即不得硬删除，必须先下线。

### 4.5 `article_revisions`

| 字段 | 类型 | 约束/说明 |
| --- | --- | --- |
| `site_id`/`id` | `BINARY(16)` | 复合主键 |
| `article_id` | `BINARY(16)` | 同站点文章 |
| `revision_number` | `BIGINT UNSIGNED` | 从 1 递增 |
| `channel_id` | `BINARY(16)` | 同站点频道 |
| `title` | `VARCHAR(200)` | 非空 |
| `slug` | `VARCHAR(80) ASCII` | 与页面共享命名空间 |
| `summary` | `VARCHAR(500)` | 空字符串表示由正文生成摘要 |
| `body_html` | `MEDIUMTEXT` | 已清洗 HTML；应用限制 200,000 字符 |
| `cover_media_id` | `BINARY(16) NULL` | 同站点媒体 |
| `seo` | `JSON` | 对应 OpenAPI `SeoMeta` |
| `content_hash` | `BINARY(32)` | 规范化正文、摘要、封面与 SEO 的哈希 |
| `created_by` | `BINARY(16)` | 同站点成员 |
| `created_at` | `DATETIME(6)` | UTC |

约束：

- `UNIQUE (site_id, article_id, revision_number)`
- `FOREIGN KEY (site_id, article_id) REFERENCES articles(site_id, id)`
- `FOREIGN KEY (site_id, channel_id) REFERENCES channels(site_id, id)`
- `FOREIGN KEY (site_id, cover_media_id) REFERENCES media(site_id, id)`
- 全文 HTML 长度和内容语义由写入服务校验；数据库保存的是清洗结果，不能视为 XSS 防护已通过。

### 4.6 `tags`

| 字段 | 类型 | 约束/说明 |
| --- | --- | --- |
| `site_id`/`id` | `BINARY(16)` | 复合主键 |
| `name` | `VARCHAR(50)` | 站点内唯一 |
| `slug` | `VARCHAR(80) ASCII` | 站点内唯一 |
| `version` | `BIGINT UNSIGNED` | 更新 CAS |
| `created_at`/`updated_at` | `DATETIME(6)` | UTC |
| `deleted_at` | `DATETIME(6) NULL` | 软删除 |

约束：`UNIQUE (site_id, name)`、`UNIQUE (site_id, slug)`。

### 4.7 `article_revision_tags`

| 字段 | 类型 | 约束/说明 |
| --- | --- | --- |
| `site_id` | `BINARY(16)` | 站点 |
| `article_revision_id` | `BINARY(16)` | 文章修订 |
| `tag_id` | `BINARY(16)` | 标签 |
| `sort_order` | `SMALLINT UNSIGNED` | API 标签顺序，0–29 |

约束：

- `PRIMARY KEY (site_id, article_revision_id, tag_id)`
- `UNIQUE (site_id, article_revision_id, sort_order)`
- 两个外键均引用同站点资源。

关联挂在不可变修订上，避免标签编辑影响历史发布快照；单修订最多 30 个标签由服务层限制。

### 4.8 `content_path_registry`

页面和文章共享站点内 slug/URL 命名空间，单表唯一约束无法跨越 `pages` 与 `articles`，因此使用路径登记表。

| 字段 | 类型 | 约束/说明 |
| --- | --- | --- |
| `site_id`/`id` | `BINARY(16)` | 复合主键 |
| `resource_type` | `VARCHAR(16)` | `page/article` |
| `resource_id` | `BINARY(16)` | 资源 UUID；多态引用，不建单一 FK |
| `slug` | `VARCHAR(80) ASCII` | 当前全局 slug |
| `path` | `VARCHAR(255) ASCII` | 由频道 path + slug 计算 |
| `version` | `BIGINT UNSIGNED` | 路径变更 CAS |
| `created_at`/`updated_at` | `DATETIME(6)` | UTC |

关键约束：

- `UNIQUE (site_id, slug)`
- `UNIQUE (site_id, path)`
- `UNIQUE (site_id, resource_type, resource_id)`
- `CHECK resource_type IN ('page','article')`

创建内容时在业务事务中写登记行；slug 或频道变化时锁定登记行、确认目标未被占用，再更新路径并登记 301。该表是“当前 URL”事实，不是发布快照；公开端仍从发布批次读取冻结路径。

## 5. cms_composition

### 5.1 区块注册表（应用内置）

首版区块定义与前端渲染器同代码发布，服务端注册表由版本化应用代码提供，不创建 `block_schemas` 表。API-044/045 返回的内存定义包含 `type`、`schema_version`、展示信息、`config_schema`、槽位声明、`data_requirement` 与 `deprecated`；`page_revisions.blocks` 只保存区块实例。若后续需要运行时新增区块类型，必须先解决“数据库 schema 与服务端渲染代码同步发布”问题，再引入持久化注册表；禁止租户上传任意 JSON Schema 取代随代码发布的渲染器契约。

已发布 schema 版本不可原地修改；调整结构必须新增版本。删除类型前必须完成内容迁移。

### 5.2 区块装配

`page_revisions.blocks` 保存完整有序树：

```json
{
  "id": "0192f0c4-7a1e-7c3a-9d21-3f5a1b2c4d5e",
  "type": "hero_banner",
  "schema_version": "1.0",
  "config": {"title": "企业首页", "image_media_id": "..."},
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

存储前必须完成以下校验：

1. `type + schema_version` 命中应用内置注册表，且未弃用。
2. `config` 通过对应 JSON Schema；出现未知字段时按 schema 的 `additionalProperties` 规则拒绝。
3. `slots` 名称、允许类型、单槽位 50 个、总区块 200 个、嵌套深度 5 层均符合限制。
4. 同页区块 ID 唯一；媒体、页面等引用写入 `media_references`/内容引用校验。
5. 禁止 `<script>`、事件属性、`javascript:`、`data:` 和自定义脚本 URL。

JSON 内的 UUID 字段在 API 保存前验证；发布 Worker 再次解引用并验证资源属于同一 `site_id`。

## 6. cms_media

### 6.1 `media`

| 字段 | 类型 | 约束/说明 |
| --- | --- | --- |
| `site_id`/`id` | `BINARY(16)` | 复合主键 |
| `filename` | `VARCHAR(255)` | 仅展示；不参与存储路径 |
| `storage_key` | `VARCHAR(128) ASCII` | 服务端随机、禁止路径穿越；站点内唯一 |
| `mime_type` | `VARCHAR(100) ASCII` | magic number 结论，限定五种 |
| `size_bytes` | `BIGINT UNSIGNED` | 默认上限 10 MiB |
| `width`/`height` | `INT UNSIGNED NULL` | 图片尺寸；PDF 为空 |
| `sha256` | `BINARY(32)` | 内容哈希 |
| `alt_text` | `VARCHAR(200) NULL` | 无障碍文本 |
| `status` | `VARCHAR(16)` | `received/validated/ready/rejected` |
| `version` | `BIGINT UNSIGNED` | alt 或状态更新 CAS |
| `created_by` | `BINARY(16)` | 同站点成员 |
| `created_at`/`updated_at` | `DATETIME(6)` | UTC |
| `deleted_at` | `DATETIME(6) NULL` | 软删除 |

约束与索引：

- `UNIQUE (site_id, storage_key)`
- `FOREIGN KEY (site_id, created_by) REFERENCES site_memberships(site_id, id)`
- `CHECK status IN ('received','validated','ready','rejected')`
- `CHECK mime_type IN ('image/jpeg','image/png','image/webp','image/gif','application/pdf')`
- `INDEX (site_id, created_at, id)`、`INDEX (site_id, sha256, size_bytes)`

契约中的 `url` 是根据媒体域名和 `storage_key` 计算的派生字段，不入库。拒绝文件不进入媒体库；临时对象由上传事务清理。

### 6.2 `media_references`

| 字段 | 类型 | 约束/说明 |
| --- | --- | --- |
| `site_id`/`id` | `BINARY(16)` | 复合主键 |
| `source_type` | `VARCHAR(24)` | `page_revision/article_revision/site_navigation/release_item` |
| `source_id` | `BINARY(16)` | 来源 UUID；修订/快照为多态引用 |
| `field_path` | `VARCHAR(255)` | 如 `blocks.2.config.image_media_id` |
| `media_id` | `BINARY(16)` | 被引用媒体 |
| `created_at` | `DATETIME(6)` | UTC |

约束：

- `UNIQUE (site_id, source_type, source_id, media_id, field_path)`
- `FOREIGN KEY (site_id, media_id) REFERENCES media(site_id, id)`
- `INDEX (site_id, media_id, source_type)`

修订被发布后，`release_items` 冻结同样的引用并写入 `source_type=release_item`。媒体删除前必须确认没有草稿引用和成功发布引用；存在引用返回 409，不能把已上线图片删成 404。

## 7. cms_publishing

### 7.1 `releases`

| 字段 | 类型 | 约束/说明 |
| --- | --- | --- |
| `site_id`/`id` | `BINARY(16)` | 复合主键 |
| `status` | `VARCHAR(16)` | `queued/running/succeeded/failed` |
| `trigger` | `VARCHAR(16)` | `manual/rollback/unpublish` |
| `target_release_id` | `BINARY(16) NULL` | 回滚目标，必须同站点且 succeeded |
| `base_slot_version` | `BIGINT UNSIGNED` | 创建批次时发布指针版本 |
| `note` | `VARCHAR(500) NULL` | 操作备注 |
| `item_count` | `INT UNSIGNED` | 冻结页面/文章数 |
| `snapshot_manifest` | `JSON` | 站点配置、导航、内容 ID/修订 ID/路径清单 |
| `snapshot_hash` | `BINARY(32) NULL` | 规范化 manifest 哈希；成功时必填 |
| `artifact_root` | `VARCHAR(255) ASCII NULL` | 不可变发布目录，如 `releases/<id>/` |
| `artifact_sha256` | `BINARY(32) NULL` | 产物集合校验值 |
| `activation_state` | `VARCHAR(16)` | `pending/active/failed/unknown`，用于外部指针核对 |
| `created_by` | `BINARY(16)` | 同站点成员 |
| `created_at` | `DATETIME(6)` | 入队时间 |
| `started_at`/`finished_at` | `DATETIME(6) NULL` | Worker 时间 |
| `error` | `VARCHAR(2000) NULL` | 摘要错误，不含堆栈/秘密 |
| `version` | `BIGINT UNSIGNED` | 发布记录 CAS |

约束与索引：

- `PRIMARY KEY (site_id, id)`
- `FOREIGN KEY (site_id, target_release_id) REFERENCES releases(site_id, id)`
- `CHECK status IN ('queued','running','succeeded','failed')`
- `CHECK trigger IN ('manual','rollback','unpublish')`
- `CHECK status <> 'succeeded' OR (snapshot_hash IS NOT NULL AND artifact_root IS NOT NULL)`
- `INDEX (site_id, created_at, id)`、`INDEX (site_id, status, created_at)`

成功发布记录不可修改快照字段。`activation_state` 允许在进程崩溃后由核对任务从 `unknown` 收敛，但不能改写 `snapshot_manifest/snapshot_hash/artifact_root`。

### 7.2 `release_items`

| 字段 | 类型 | 约束/说明 |
| --- | --- | --- |
| `site_id`/`id` | `BINARY(16)` | 复合主键 |
| `release_id` | `BINARY(16)` | 发布批次 |
| `resource_type` | `VARCHAR(16)` | `page/article` |
| `resource_id` | `BINARY(16)` | 页面/文章 |
| `revision_id` | `BINARY(16)` | 冻结的页面/文章修订 |
| `revision_number` | `BIGINT UNSIGNED` | 冻结修订号 |
| `path` | `VARCHAR(255) ASCII` | 发布时路径 |
| `snapshot` | `JSON` | 解析后的公开 DTO、区块引用和 SEO 数据 |
| `content_hash` | `BINARY(32)` | 单页快照哈希 |
| `created_at` | `DATETIME(6)` | UTC |

约束：

- `UNIQUE (site_id, release_id, resource_type, resource_id)`
- `UNIQUE (site_id, release_id, path)`
- `FOREIGN KEY (site_id, release_id) REFERENCES releases(site_id, id)`
- `CHECK resource_type IN ('page','article')`

`snapshot` 不可更新。成功批次的 `release_items` 是回滚和公开读模型依据，不能从当前草稿表重新拼接。

活动批次的 `content.json` 由 `scripts/export_release_snapshot.py` 导出。导出器校验
`release_artifacts.sha256/size_bytes` 后将其原子写入部署输入路径；导出是只读投影，
不创建新 release、job 或 outbox 事件。

部署侧不把 GitHub `site-dist` 写回 `release_artifacts`。部署 artifact 使用独立命名空间
`site-dist-<release_id>-r<run_attempt>`、`site-dist-sha256-...` 与 `site-dist-meta-...`；
metadata 绑定 `release_id`、snapshot SHA-256、commit、site base URL 和 dist manifest
SHA-256。`release_artifacts` 继续只表示 Worker 在服务端不可变发布目录中的正式产物；
部署副本是可追溯派生物，不改变该表的只追加语义。

### 7.3 `release_artifacts`

| 字段 | 类型 | 约束/说明 |
| --- | --- | --- |
| `site_id`/`id` | `BINARY(16)` | 复合主键 |
| `release_id` | `BINARY(16)` | 发布批次 |
| `artifact_type` | `VARCHAR(24)` | `html/page-data/sitemap/robots/redirects/content/manifest/media-manifest` |
| `url_path` | `VARCHAR(255) ASCII` | 公开相对路径 |
| `storage_key` | `VARCHAR(255) ASCII` | 发布目录内对象键 |
| `sha256` | `BINARY(32)` | 文件哈希 |
| `size_bytes` | `BIGINT UNSIGNED` | 文件大小 |
| `created_at` | `DATETIME(6)` | UTC |

约束：

- `UNIQUE (site_id, release_id, url_path)`
- `UNIQUE (site_id, release_id, storage_key)`
- `FOREIGN KEY (site_id, release_id) REFERENCES releases(site_id, id)`
- `INDEX (site_id, release_id, artifact_type)`

### 7.4 `publish_slots`

`publication_slots` 的单站点等价物，保留未来多 slot 的扩展位。

| 字段 | 类型 | 约束/说明 |
| --- | --- | --- |
| `site_id`/`id` | `BINARY(16)` | 复合主键 |
| `slot_key` | `VARCHAR(32) ASCII` | 首版固定 `default` |
| `current_release_id` | `BINARY(16) NULL` | 当前线上批次 |
| `version` | `BIGINT UNSIGNED` | CAS 指针版本，从 1 开始 |
| `updated_at` | `DATETIME(6)` | UTC |

约束：`UNIQUE (site_id, slot_key)`；`FOREIGN KEY (site_id, current_release_id) REFERENCES releases(site_id, id)`。

发布成功的 CAS 规则：

```sql
UPDATE publish_slots
SET current_release_id = :release_id,
    version = version + 1,
    updated_at = UTC_TIMESTAMP(6)
WHERE site_id = :site_id
  AND slot_key = 'default'
  AND version = :release_base_slot_version;
```

受影响行数为 1 才可将该批次标为 `succeeded` 并更新内容 `published_revision_id`；为 0 表示有更新批次已激活，当前批次失败为陈旧发布，不能覆盖线上指针。

### 7.5 发布事务顺序

1. 创建发布：校验权限；`INSERT releases(status='queued', base_slot_version=publish_slots.version)`；同一事务写 `outbox_events(event_type='release.requested')`；返回 202。
2. 领取任务：Worker 通过 `SELECT ... FOR UPDATE SKIP LOCKED` 领取 outbox/任务，并在 `job_runs` 写入 `lease_owner/lease_until/lease_generation`。
3. 固化内容：重新读取所有 status 为 `approved` 且 `approved_revision_id=current_revision_id` 的内容；写入 `release_items` 和历史快照引用。
4. 构建产物：写入唯一 `releases/<release_id>/` 目录，生成 HTML、sitemap、robots、manifest 和 301 清单；绝不覆盖历史发布目录。
5. 激活：在数据库事务中比较 `publish_slots.version = releases.base_slot_version`，成功则切换 `current_release_id`、更新内容线上修订、批次 `succeeded/active`；冲突则批次 `failed`，线上不变。
6. 指针同步：文件系统/对象存储的 `current` 别名以幂等操作指向批次目录；短暂中断由 `activation_state=unknown` 的核对任务根据数据库指针修复。
7. 下线：创建 `trigger='unpublish'` 的新批次；构建一份不含目标路径的新快照并走同一 CAS。历史批次和产物保留。
8. 回滚：目标批次必须 `succeeded`；创建新批次，复制或引用目标 `release_items`/artifacts，经新的 CAS 激活，不改写任何历史批次。

回滚允许恢复 `offline` 内容，但不会隐式恢复软删除资源；目标批次含已删除页面/文章时拒绝创建回滚批次，已排队回滚在激活前也会复查并失败。

下线会推进 `publish_slots.version` 形成失效屏障；删除不推进该屏障，以保留已排队 unpublish 的激活能力。普通发布在 stage 与 confirm 两处按 `release_items` 行锁复查资源未删除且非 `offline`，复查失败时批次直接失败，不切换线上指针。

发布失败、租约丢失或外部结果不确定时不得直接重发可能已发生的非幂等动作；Worker 必须先查询已写入的唯一目录/指针状态，再决定接续或失败。

### 7.6 `redirects`

| 字段 | 类型 | 约束/说明 |
| --- | --- | --- |
| `site_id`/`id` | `BINARY(16)` | 复合主键 |
| `from_path` | `VARCHAR(255) ASCII` | 旧路径 |
| `to_path` | `VARCHAR(255) ASCII` | 最终路径，禁止链式跳转 |
| `status_code` | `SMALLINT UNSIGNED` | 固定 301 |
| `source_type` | `VARCHAR(16)` | `page/article/channel/tag` |
| `source_id` | `BINARY(16)` | 变更源 |
| `active` | `TINYINT(1)` | 当前是否随下一次发布生效 |
| `created_at`/`updated_at` | `DATETIME(6)` | UTC |

约束：`UNIQUE (site_id, from_path)`；`CHECK status_code = 301`。服务层检测目标是否又作为来源，禁止循环和多跳。成功发布会把 active 规则冻结进 `release.snapshot_manifest`。

### 7.7 `preview_tokens`

| 字段 | 类型 | 约束/说明 |
| --- | --- | --- |
| `site_id`/`id` | `BINARY(16)` | 复合主键 |
| `resource_type` | `VARCHAR(16)` | `page/article` |
| `resource_id` | `BINARY(16)` | 草稿资源 |
| `resource_revision_id` | `BINARY(16)` | 创建预览时冻结的页面/文章修订 |
| `revision_number` | `BIGINT UNSIGNED` | 与冻结修订号一致 |
| `token_hash` | `BINARY(32)` | HMAC/令牌摘要；不存明文 |
| `expires_at` | `DATETIME(6)` | 默认 30 分钟 |
| `revoked_at` | `DATETIME(6) NULL` | 编辑新修订、下线、删除或主动撤销 |
| `created_by` | `BINARY(16)` | 同站点成员 |
| `created_at` | `DATETIME(6)` | UTC |

约束：`UNIQUE (token_hash)`；`CHECK revision_number >= 1`；`INDEX (site_id, resource_type, resource_id, expires_at)`。令牌绑定 `resource_revision_id`，读取始终为该冻结修订并输出 `noindex,nofollow`，且不进 sitemap。

### 7.8 `idempotency_keys`

| 字段 | 类型 | 约束/说明 |
| --- | --- | --- |
| `site_id`/`id` | `BINARY(16)` | 复合主键 |
| `actor_membership_id` | `BINARY(16)` | 发起成员 |
| `operation` | `VARCHAR(64) ASCII` | 如 `release.create`、`release.rollback` |
| `idempotency_key` | `VARCHAR(128) ASCII` | 客户端提供的键 |
| `request_hash` | `BINARY(32)` | 规范化请求哈希 |
| `resource_id` | `BINARY(16)` | 首次返回的资源 |
| `response_status` | `SMALLINT UNSIGNED` | 首次业务结果 |
| `expires_at` | `DATETIME(6)` | 默认 24 小时 |
| `created_at` | `DATETIME(6)` | UTC |

约束：`UNIQUE (site_id, actor_membership_id, operation, idempotency_key)`。重复键且请求哈希相同返回原资源；哈希不同返回 409，不能创建第二个发布批次。

## 8. 异步与审计

### 8.1 `outbox_events`

| 字段 | 类型 | 约束/说明 |
| --- | --- | --- |
| `site_id`/`id` | `BINARY(16)` | 复合主键 |
| `event_type` | `VARCHAR(80) ASCII` | 如 `release.requested` |
| `aggregate_type` | `VARCHAR(32) ASCII` | `release/media` 等 |
| `aggregate_id` | `BINARY(16)` | 聚合 UUID |
| `dedupe_key` | `VARCHAR(128) ASCII` | 业务幂等键 |
| `payload` | `JSON` | 仅 ID/版本上下文，不含秘密或完整正文 |
| `status` | `VARCHAR(16)` | `pending/claimed/published/failed` |
| `attempt` | `INT UNSIGNED` | 领取次数 |
| `available_at` | `DATETIME(6)` | 可领取时间 |
| `claimed_at`/`published_at` | `DATETIME(6) NULL` | 处理时间 |
| `last_error` | `VARCHAR(1000) NULL` | 脱敏摘要 |
| `created_at` | `DATETIME(6)` | UTC |

约束：`UNIQUE (site_id, dedupe_key)`；`INDEX (site_id, status, available_at, id)`。事件与业务变更在同一事务提交。

### 8.2 `job_runs`

| 字段 | 类型 | 约束/说明 |
| --- | --- | --- |
| `site_id`/`id` | `BINARY(16)` | 复合主键 |
| `kind` | `VARCHAR(64) ASCII` | `release_build/release_activate/media_delete` |
| `resource_type` | `VARCHAR(32) ASCII` | 目标资源类型 |
| `resource_id` | `BINARY(16)` | 目标 UUID |
| `status` | `VARCHAR(16)` | `pending/running/succeeded/failed/cancelled` |
| `attempt` | `INT UNSIGNED` | 从 0 递增 |
| `idempotency_key` | `VARCHAR(128) ASCII` | 任务业务键 |
| `expected_resource_version` | `BIGINT UNSIGNED` | 领取时看到的资源版本 |
| `lease_owner` | `VARCHAR(128) NULL` | Worker 实例 |
| `lease_until` | `DATETIME(6) NULL` | 租约到期 |
| `lease_generation` | `BIGINT UNSIGNED` | 每次领取递增，写回 CAS |
| `last_error` | `VARCHAR(1000) NULL` | 脱敏摘要 |
| `created_at` | `DATETIME(6)` | UTC |
| `started_at`/`finished_at` | `DATETIME(6) NULL` | 执行时间 |

约束与索引：

- `UNIQUE (site_id, kind, idempotency_key)`
- `CHECK status IN ('pending','running','succeeded','failed','cancelled')`
- `INDEX (site_id, kind, status, created_at, id)`
- `INDEX (site_id, status, lease_until)`

`job_runs.status` 与 `releases.status` 是两层视角：`releases` 表达业务批次，`job_runs` 表达执行尝试；映射为 `queued↔pending`、`running↔running`、`succeeded↔succeeded`、`failed↔failed`。所有业务写回必须同时满足 `lease_generation`、`status='running'` 和最新资源版本。

### 8.3 `audit_logs`

| 字段 | 类型 | 约束/说明 |
| --- | --- | --- |
| `site_id`/`id` | `BINARY(16)` | 复合主键 |
| `actor_membership_id` | `BINARY(16) NULL` | 系统任务为空 |
| `actor_role` | `VARCHAR(32) NULL` | 事件发生时的角色快照 |
| `action` | `VARCHAR(64) ASCII` | 如 `content.approve/release.succeeded/auth.login_failed` |
| `resource_type` | `VARCHAR(32) ASCII` | 目标类型 |
| `resource_id` | `BINARY(16) NULL` | 目标 UUID |
| `from_state`/`to_state` | `VARCHAR(32) NULL` | 状态迁移 |
| `redacted_diff` | `JSON` | 只含允许的变更字段，不含密码、令牌、完整正文 |
| `request_id` | `VARCHAR(64) ASCII` | 请求/任务追踪 ID |
| `client_ip` | `VARCHAR(64) NULL` | 可信代理归一化后的客户端 IP |
| `user_agent` | `VARCHAR(512) NULL` | 请求 User-Agent |
| `trace_id` | `VARCHAR(64) ASCII NULL` | 跨任务关联 |
| `occurred_at` | `DATETIME(6)` | UTC |

索引：`(site_id, occurred_at, id)`、`(site_id, resource_type, resource_id, occurred_at)`、`(site_id, actor_membership_id, occurred_at)`。审计默认保留 180 天；业务变更和必须同事务的审计写入失败时，整个业务事务回滚。

## 9. 关键唯一约束示例

```sql
CREATE TABLE tags (
  site_id BINARY(16) NOT NULL,
  id BINARY(16) NOT NULL,
  name VARCHAR(50) NOT NULL,
  slug VARCHAR(80) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  version BIGINT UNSIGNED NOT NULL DEFAULT 1,
  created_at DATETIME(6) NOT NULL,
  updated_at DATETIME(6) NOT NULL,
  deleted_at DATETIME(6) NULL,
  PRIMARY KEY (site_id, id),
  UNIQUE KEY uq_tags_site_slug (site_id, slug),
  UNIQUE KEY uq_tags_site_name (site_id, name),
  CONSTRAINT fk_tags_site FOREIGN KEY (site_id) REFERENCES sites (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE content_path_registry (
  site_id BINARY(16) NOT NULL,
  id BINARY(16) NOT NULL,
  resource_type VARCHAR(16) NOT NULL,
  resource_id BINARY(16) NOT NULL,
  slug VARCHAR(80) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  path VARCHAR(255) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  version BIGINT UNSIGNED NOT NULL DEFAULT 1,
  created_at DATETIME(6) NOT NULL,
  updated_at DATETIME(6) NOT NULL,
  PRIMARY KEY (site_id, id),
  UNIQUE KEY uq_paths_site_slug (site_id, slug),
  UNIQUE KEY uq_paths_site_path (site_id, path),
  UNIQUE KEY uq_paths_resource (site_id, resource_type, resource_id),
  CONSTRAINT chk_paths_resource_type CHECK (resource_type IN ('page','article')),
  CONSTRAINT fk_paths_site FOREIGN KEY (site_id) REFERENCES sites (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
```

软删除记录继续占用 slug/path 唯一键，避免历史 URL 被静默复用；若业务明确允许复用，必须先通过 301 策略和审计流程解除登记，不能直接物理删除。

## 10. 内容版本与发布快照

### 10.1 内容版本不变式

1. 每次内容保存插入新修订；`page_revisions/article_revisions` 无 `UPDATE` 业务路径。
2. `pages.revision` / `articles.revision` 与 `current_revision_id.revision_number` 必须一致。
3. `pending_review` 和 `approved` 修订不可修改；编辑会创建新修订并回到 `draft`。
4. `approved_revision_id` 只能由审核事务写入，且不得等于 `last_submitted_by` 执行的四眼审核。
5. 发布 Worker 只选择 `status='approved' AND approved_revision_id=current_revision_id` 的内容。
6. `published_revision_id` 只在发布 CAS 成功事务中更新；编辑已发布内容不改变它。
7. 修订、发布项、快照 manifest、产物哈希和审计写入后不可变。

### 10.2 发布快照边界

一次成功发布包含并冻结：

- 触发时 `sites` 配置与当前导航修订。
- 所有符合条件的页面/文章资源 ID、修订 ID、发布路径和解析后的公开 DTO。
- 区块 `type/schema_version/config` 与媒体最终 URL。
- sitemap、robots、301、Organization/Article JSON-LD 和静态资源清单。

`releases.snapshot_manifest + release_items + release_artifacts + publish_slots.current_release_id` 共同定义线上状态。公开端不得用当前草稿表拼装线上内容，否则编辑、标签或频道变更会越过发布边界。

### 10.3 回滚

回滚不从草稿重建，而是：

1. 校验目标批次属于同一站点且 `status='succeeded'`。
2. 创建新的 `trigger='rollback'` 批次，记录 `target_release_id`。
3. 复用目标 `release_items/artifacts` 的冻结快照和路径清单。
4. 用新的 `base_slot_version` 执行 `publish_slots` CAS。
5. 将内容 `published_revision_id` 对齐到目标批次冻结值。

回滚不会修改目标批次或任何历史修订。

## 11. 与 OpenAPI 契约的对应

| OpenAPI schema/端点 | 数据来源 | 说明 |
| --- | --- | --- |
| `User` / `SessionResponse` / API-001~003 | `users`, `site_memberships`, `sessions` | `role` 来自当前站点 membership；CSRF 只存摘要 |
| `Site` / API-004~005 | `sites` | JSON 字段直接映射 `SeoDefaults/OrganizationJsonLd` |
| `Navigation` / API-006~007 | `site_navigation_revisions` 当前行 | `items` JSON 映射；发布时冻结进 manifest |
| `Channel` / API-008~013 | `channels` | `path` 由频道树生成；移动/改 slug 同步 `redirects` |
| `PageSummary/PageDetail` / API-014~024 | `pages + page_revisions + content_path_registry` | `revision` 必须来自资源头，`blocks/seo` 来自当前修订 |
| `ArticleSummary/ArticleDetail` / API-025~034 | `articles + article_revisions + tags` | `author` 由 `author_id -> users` 组装；`tags` 来自修订关联 |
| `Tag` / API-035~038 | `tags` | API 可不暴露 `site_id`，仓储查询仍强制过滤 |
| `Media` / API-039-043 | `media + media_references` | `url` 派生；删除前检查引用 |
| `BlockSchema` / API-044~045 | 应用内置版本化区块注册表 | 不建表；schema 随服务端代码发布，保存时再次校验 |
| `PreviewLink` / API-024、034 | `preview_tokens` | URL/token 派生；不把 token 明文入库 |
| `Release` / API-046~049 | `releases + release_items + publish_slots` | API 字段映射资源头；`item_count` 为冻结项数 |
| `PublicSite/PublicChannel` / API-050~051 | 当前 `release` 的 manifest | 不读取草稿表 |
| `PublicPage/PublicArticle*` / API-052~054 | `release_items.snapshot` | 返回发布时冻结的 DTO 与已授权媒体 URL |
| `SitemapResponse` / API-055 | 当前 release 的 sitemap artifact/manifest | 仅包含成功快照中的 published 内容 |
| `robots` / API-056 | 当前 release 的 robots artifact | 固定由发布 Worker 生成 |
| `RedirectList` / API-057 | 当前 release 的 redirects 快照 | old path 直接指向最终 path |
| `HealthResponse` / API-058 | 运行时配置 | 不依赖数据库，不建立业务表 |

### 11.1 待协调的契约约束

以下差异不修改 `contracts/`，但会影响 M1 实现，需由契约负责人确认：

1. `PATCH /pages/{page_id}` 与 `PATCH /articles/{article_id}` 的 `PageUpdateRequest/ArticleUpdateRequest` 没有 `revision` 或 `If-Match`，而规格和 `PageBlocksUpdateRequest` 使用 revision 乐观锁。建议统一增加 `revision` 或 ETag/If-Match；否则元数据更新存在丢失并发修改的风险。
2. `PUT /navigation`、`PATCH /site` 和频道更新没有版本/ETag 请求字段；数据模型保留 `version`，但契约无法表达冲突。
3. `ChannelUpdateRequest` 允许 `parent_id`，同时存在 `POST /channels/{id}/move`；需明确移动语义，避免两个端点产生不同校验。
4. `Idempotency-Key` 是可选 header，而规格承诺 24 小时重复请求复用批次；需明确无 header 时是否允许重复创建批次。
5. OpenAPI 错误响应多为 `default` 包装，未逐端点声明 409/422 等业务状态；M1 实现和契约测试应补齐状态码与错误条件。

## 12. Alembic 迁移顺序建议

仓库已有 `0001_baseline` 空基线迁移；M0 不创建产品表。建议按以下顺序拆分，便于回滚、审查和并行开发：

| revision | 里程碑 | 内容 | 依赖 |
| --- | --- | --- | --- |
| `0001_baseline` | M0 | 空基线、Alembic 版本表 | PR #1 |
| `0002_m1_identity_content_media` | M1 | 身份、站点、内容、媒体与审计表 | `0001` |
| `0003_m3_publishing` | M3 | 审核修订指针、发布、预览、幂等、outbox/job_runs、默认 `publish_slots` 种子 | `0002` |
| `0004_m4_public_redirects` | M4 | 301 路径重定向登记表 | `0003` |
| `0005_m4_home_page` | M4 | `sites.home_page_id` 与首页外键 | `0004` |
| `0006_m5_shared_runtime` | M5 | 共享限流计数与公开缓存表 | `0005` |
| `0007_m5_audit_context` | M5 | 审计角色、IP 与 User-Agent 快照 | `0006` |

**M5 共享运行时表 `shared_rate_limits` / `shared_public_cache`**

`shared_rate_limits` 以 `(site_id, scope, bucket_key, window_started_at)` 为主键，
`bucket_key` 是 IP/主体摘要；`count` 通过数据库原子 upsert 递增，使多个 API
worker 共享同一窗口。

`shared_public_cache` 以 `(site_id, cache_key)` 为主键，`payload` 是公开 DTO 的
JSON，`expires_at` 是数据库 UTC 时间。cache key 包含 active release ID，成功发布
或 active unpublish 后自然切换键空间。

迁移原则：

- 每个 revision 只做一类变更，先建父表再建复合外键；`sites -> navigation`、`pages/articles -> revisions` 等循环引用先以可空指针建头表，随后创建修订表，再用 `ALTER TABLE` 补 FK，确保创建事务可一次完成。
- `downgrade()` 必须可逆；不可逆数据修复另立运维脚本，不能在普通迁移中静默丢数据。
- M1 所有表先以 `site_id` 和唯一约束落地，再做 API 实现；禁止先写无站点过滤的仓储。
- 每次迁移在真实 MySQL 8 `_test` schema 执行 `upgrade head -> downgrade base -> upgrade head`，测试与迁移一起审查。
- 发布表上线前新建 `publish_slots(site_id, slot_key='default', version=1)`；不得用应用启动时隐式建行替代迁移种子。

## 13. 必须由实现层保证的数据库外行为

数据库约束能阻止重复 slug、跨站点 FK、非法状态枚举和基础长度，但以下规则必须由服务层事务保证：

- 频道最多两级、禁止自环/后代移动、空频道才可删除。
- 页面/文章共享 slug/path 命名空间及保留字校验。
- 审核四眼原则与作者所有权。
- 区块 JSON Schema、槽位类型、嵌套深度、媒体资源归属。
- 富文本 HTML 白名单和 URL 协议校验。
- 发布 `base_slot_version` CAS、Worker 租约代际、租约丢失后的写回阻断。
- 301 无链式跳转和无循环；媒体被草稿或成功发布引用时禁止删除。
- 跨站点所有读取、更新、导出、预览和发布解析均以可信会话/任务上下文注入 `site_id`。

这些规则应在 M1 失败测试中先覆盖 RED，再实现并通过真实 MySQL 集成测试；结构性表存在不等于业务约束已验收。

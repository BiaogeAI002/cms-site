# cms-site 部署方案（M4–M5）

- **文档状态**：方案设计稿；M5 已新增 dry-run 部署 workflow 与 Nginx 安全头模板，仍未实际部署，不包含可用基础设施
- **基线**：分支起点 `b558b66`（M4 公开 API 与站点渲染）；PR #32 评审基线 `main` @ `56ffdee`（含 #30 M5 安全验收记录）；评审修复已 rebase 到 `main` @ `33f5215`（含 #31 供应链门禁）。这些提交只增加文档/CI/锁文件，不改变本文引用的应用行为；本文以当前分支代码与 `main` 的部署事实为准
- **日期**：2026-12-02
- **关联文档**：[产品与技术规格](./spec.md)、[数据模型](./data-model.md)、[安全验收标准](./security-ac.md)、[CI 门禁](./ci-gates.md)、[验收测试计划](./acceptance-tests.md)、[M5 安全验收记录](./m5-security-acceptance.md)、[API 契约](../contracts/openapi.yaml)

**标记约定**：

- **已实现**：当前 `main` 可验证的行为。
- **设计中**：规格、数据模型或契约已定义，但代码尚未落地；本文会明确标出与当前实现的差距。
- **假设 D-xx**：本文推进所需、但仓库尚无实现或选型的事项；上线前必须评审确认。

> 当前 `main` 已实现 M1–M4 的身份、内容、媒体、审核、发布 Worker、预览、公开 API 与公开站点渲染（对应迁移 `0001`–`0005`）。M5 分支新增 dry-run 部署、共享限流/缓存、active release 快照导出与 `release-snapshot` 上传 workflow；生产目标主机仍需接入。

## 1. 当前实现边界与假设

### 1.1 已实现 / 未实现

| 能力 | 当前状态 | 依据 |
| --- | --- | --- |
| 后端骨架 | **已实现**：`create_app`、`/healthz`、统一错误结构、`X-Request-ID`、CORS 白名单、请求体上限中间件、认证/CSRF 依赖、生产配置校验 | `backend/app/main.py`、`backend/app/errors.py`、`backend/app/api/body_limit.py`、`backend/app/security/`、`backend/app/config.py` |
| 业务 API | **M1–M4 已实现**：登录/登出/当前用户、站点/导航、频道、页面、文章、标签、媒体 CRUD、审核/发布/预览/回滚，以及 `/public/v1/*` 公开只读端点 | `backend/app/api/`、`backend/app/cms/`、`contracts/openapi.yaml`、`scripts/check_contract.py` |
| 数据库 | 引擎与会话工厂**已实现**；迁移 `0001_baseline`–`0005_m4_home_page` 已覆盖身份/内容/媒体、发布、公开重定向与首页 | `backend/app/db.py`、`backend/alembic/versions/`、`docs/data-model.md` |
| 发布 Worker | **M3 已实现**：outbox/job_runs 租约、不可变产物目录、CAS 激活、回滚与恢复；入口为 `python -m app.cms.publishing.worker` | `backend/app/cms/publishing/worker.py` |
| 管理端 | **M2 已实现**：区块协议 v1、页面/文章编辑器、媒体库与内容列表 | `web/admin/`、`web/packages/blocks/` |
| 公开站点 | **M4 已实现**：六类区块渲染、公开站点 SSG、sitemap/robots/redirects 与公开 API 取数；`build:release` 为唯一生产构建路径 | `web/site/`、`web/site/scripts/prerender.mjs`、`.github/workflows/ci.yml` |
| CI | **PR #7 已落地并随 M1–M4 扩展**：`quality`、`contract`、`web`、`mysql-migrations`、`secret_scan`、`dependency_audit` 并行，`ci-gate` 以 `always()` 汇总阻断；Web job 已执行覆盖率与 18 张视觉基线 | `.github/workflows/ci.yml`、`docs/ci-gates.md` |
| 部署资产 | **M5 新增 dry-run workflow 与 Nginx 安全头模板**：`.github/workflows/deploy.yml`、`deploy/nginx/security-headers.conf`、`deploy/nginx/public-api-headers.conf`、`deploy/nginx/preview-headers.conf`、`deploy/nginx/site.conf.example`、`deploy/nginx/admin-security-headers.conf`、`deploy/nginx/admin.conf.example`；仍无 Dockerfile、真实目标主机、监控/备份自动化 | 仓库文件、本文 6.2/7.2 |

### 1.2 假设清单

| 编号 | 假设 |
| --- | --- |
| D-01 | 生产运行在 Linux 主机上，TLS 终止在 Nginx 或云负载均衡；使用 systemd 还是容器编排尚未决定。 |
| D-02 | 首次上线采用单机拓扑；单机不满足 spec 第 12 章的 99.9% 可用性目标，作为已接受偏差（待产品/运维签收，见 B-05）；MVP 可用性目标见 2.2，可扩展拓扑作为演进方向。 |
| D-03 | 管理端与公开站点使用不同主机名（如 `admin.example.com`、`www.example.com`）。若最终选择同域 `/admin/`，需在 M2 调整 Vite `base` 与 Nginx 路由；当前 `web/admin/src/router.ts` 使用 `import.meta.env.BASE_URL`，已留出该入口。 |
| D-04 | MVP 的发布产物与媒体落本地磁盘，沿用 spec A-05/A-06；CDN 与对象存储供应商未定（spec 第 15 章）。 |
| D-05 | 发布 Worker 与 API 使用同一代码库、以独立进程部署（spec A-06）；入口已实现（`python -m app.cms.publishing.worker`），systemd/容器进程管理方式未定。 |
| D-06 | 异步队列只使用 MySQL 的 `outbox_events`/`job_runs`，不引入 Redis、Celery 或外部消息队列（spec 7.6）；该约束针对异步队列，不排除为限流/短缓存引入 Redis（见 D-11）：若引入，必须作为独立基础设施评审并纳入运维范围。 |
| D-07 | 可观测性后端（Prometheus/Grafana、云日志等）未选型；本文的指标与告警是建议清单，阈值需在 M5 压测后校准。 |
| D-08 | 已实现 `CMS_RELEASE_ROOT`（默认 `releases`）与 `CMS_RELEASE_LEASE_SECONDS`（默认 240）；`CMS_WORKER_ID`、`CMS_WORKER_POLL_INTERVAL_SECONDS`、`CMS_WORKER_CONCURRENCY`、`CMS_RELEASE_RETENTION` 等调度变量仍不存在，落地时必须同步 `config.py`、`.env.example`、`DEVELOPMENT.md` 与测试。 |
| D-09 | 部署流水线基于 GitHub Actions；M5 已新增手动 dry-run 的 `.github/workflows/deploy.yml`，但镜像仓库、目标主机、自动触发与 OIDC/密钥注入方式未定；当前没有 Dockerfile，也没有任何真实部署步骤。 |
| D-10 | 备份采用 MySQL 每日全量 + binlog、媒体与发布目录文件级备份；备份介质、保留周期与工具（mysqldump/XtraBackup）待定，RPO/RTO 目标沿用 spec 第 12 章。 |
| D-11 | 多进程/多实例部署时（包括单机 `uvicorn --workers 2`），登录、公开读取与预览限流以及 5 秒公开缓存必须放在共享存储（AC-SEC-16）；Redis 或 MySQL 的选型、键结构与故障语义未定，见 4.6。 |
| D-12 | 当前 `CMS_SECRET_KEY` 是单密钥、没有 key ring；轮换会让现有会话与预览令牌立即失效，必须按维护窗口执行。 |
| D-13 | 机器规格、API 进程数与发布频率未定；性能目标沿用 spec 第 12 章：公开端 p95 ≤ 100 ms、管理端普通接口 p95 ≤ 300 ms、500 页规模发布构建 ≤ 120 s。 |
| D-14 | M4 已提供公开站点渲染、公开 API 与 SSG 产物；生产公开产物仍归发布 Worker/发布批次管理，部署 workflow 只做 dry-run 校验，CI 不直接写 `current` 指针。 |
| D-15 | 本文出现的 `/srv/cms/...`、`/etc/cms/...`、`cms` 运行用户等路径与账户是建议值，实施时以主机规范为准。 |
| D-16 | `/healthz` 保持为存活探针，不访问数据库；就绪探针 `/readyz` 与指标端点 `/metrics` 尚未实现。新增运行时路径必须先更新 OpenAPI 契约与追踪链，否则契约覆盖检查会失败。 |
| D-17 | **已解决**：`.github/workflows/release-snapshot.yml` 在私有 release runner 上校验 active release、生成 `release-snapshot.json` 并上传 `cms-site-release-snapshot`；deploy 的 `artifact` 模式直接消费该 run。 |

### 1.3 目标与非目标

**目标**：给出管理端、FastAPI 后端、MySQL、公开站点 SSG 产物、发布 Worker 的生产拓扑；定义发布、回滚、配置、安全、可观测性与 CI/CD 的落地方案；列出上线前必须关闭的检查项。

**非目标**：本文不实际部署、不提供 IaC、不修改代码、不选定 CDN/对象存储/监控供应商；供应商选择仍以 spec 第 15 章的未决项为准。

### 1.4 M4/M5 上线阻断项（本轮文档 PR 未实施）

以下事项不能只靠上线检查表补偿。未实施清单保留 **B-01（启动硬校验代码）、B-04（DB 授权）、B-05（可用性签收）**；B-03 已由 PR #7 落地，B-02 的 Worker 两阶段激活与 unknown 核对由 M3 PR #24 实施并接受 QA 验证。

| 编号 | 阻断项 | 验收标准 | 责任落点 |
| --- | --- | --- | --- |
| B-01 | 生产数据库默认凭据启动拒绝（AC-SEC-23 第 4 条） | `CMS_ENV=prod` 且 `CMS_DATABASE_URL` 使用默认凭据对（user=`cms` 且 password=`cms`，含完整默认 URL `cms:cms@127.0.0.1:3306/cms`）时，`Settings` 抛错、进程非零退出；pytest 覆盖默认 pair 换主机/库名仍拒绝、仅用户名相同但强密码通过、仅库名相同但不同主机通过、自定义生产 URL 通过、非生产默认 URL 通过 | `backend/app/config.py`、`backend/tests/test_config.py`（本轮未改，实现要求见 4.2） |
| B-02 | 发布激活协议统一与故障注入 | 按 3.1 的“数据库 CAS → 指针同步 → active 确认”实现；`/public/v1/*` 只暴露 `activation_state='active'` 快照；pending/unknown 有修复 SLA 与告警；故障注入覆盖指针同步失败、active 更新失败、租约丢失、并发激活 | M3 Worker 与 M4 公开端 active 过滤均已实施 |
| B-04 | 审计只追加权限 | 按 4.4 的授权模型落地；应用账号对审计表无 UPDATE/DELETE；清理任务独立账号；权限审查与测试留证 | DBA/迁移与安全测试（本轮未改） |
| B-05 | 单机可用性偏差签收 | 产品/运维书面接受 2.2 的 MVP 单机目标，并写入 spec M5 退出条件；未签收不得上线 | 产品/运维（本轮未改） |

**B-03 已落地（PR #7）**：`ci-gate` 汇总 job 已落地，`quality`、`contract`、`web`、`mysql-migrations`、`secret_scan`、`dependency_audit` 任一失败、跳过或取消都会使 `ci-gate` 失败（`docs/ci-gates.md` §3）。

> 注：`docs/README.md` 的 deployment.md 索引行已同步为 B-03 已落地（PR #7），其余阻断项为 B-01/B-04/B-05；B-02 已由 M3/M4 实现并待 QA 证据。

### 1.5 M5 上线阻断项：公开站点生产构建口径

PR #25 引入 `build:release` 之前，部署文档与 README 的生产构建指引使用 `pnpm build`；而 `web/site` 的默认 `build` 会显式放行演示快照，只有 `build:release` 在缺少 `CMS_SITE_SNAPSHOT` 时 fail-fast。生产构建若继续走 `pnpm build`，会在没有真实快照时仍产出演示站点，绕过这一保护。

| 阻断项 | 现状 | 验收标准 | 责任落点 |
| --- | --- | --- | --- |
| 生产公开站点必须使用 `build:release` | 严格路径、active release 导出与 snapshot artifact 生产方已落地；生产目标主机仍未接入 | 发布流水线只执行 `pnpm --filter @cms/site build:release` 并设置 `CMS_SITE_SNAPSHOT`；生产构建链中不出现 `CMS_SITE_ALLOW_DEMO_SNAPSHOT=true`；`snapshot_source=sample` 只允许 dry-run | `.github/workflows/release-snapshot.yml` + `.github/workflows/deploy.yml` |

## 2. 目标拓扑

### 2.1 组件与职责

| 组件 | 职责 | 单机运行形态 | 可扩展形态 | 状态 |
| --- | --- | --- | --- | --- |
| 入口 Nginx / 负载均衡 | TLS 终止、静态文件、反向代理、安全响应头 | 单机 Nginx | 云 LB + CDN/WAF | M5 模板已入库（`deploy/nginx/`），未部署 |
| FastAPI API | 管理端与公开端 API、`/healthz` | uvicorn 进程（systemd） | 多实例无状态 | M1–M4 已实现 |
| MySQL 8.0+ | 业务数据、`outbox_events`、`job_runs`、审计 | 单实例，仅监听本机/内网 | 托管 HA + 备份/PITR | 迁移 `0001`–`0005` |
| 发布 Worker | 领取 outbox、构建/激活/回滚发布快照 | 与 API 同代码库的独立进程 | 多 Worker 租约竞争 | M3 已实现 |
| 管理端 | 运营界面 | Nginx 静态目录 | 静态目录 + CDN（HTML 不缓存） | M2 已实现 |
| 公开站点 | 访客页面与资源 | Nginx 读取 `current` 快照目录 | 对象存储 + CDN | M4 已实现 |
| 媒体存储 | 上传图片与 PDF | 本地目录 | 对象存储/媒体域名 | M2 已实现 |
| 备份与监控 | 备份、指标、告警、日志汇聚 | 主机外 | 托管服务 | 备份命令见 6.4；监控未实现 |

### 2.2 单机拓扑（MVP 默认）

单机把 Nginx、API、Worker、MySQL 与发布产物放在同一台主机，用进程边界隔离职责；适合首次上线与中小流量站点。

```mermaid
flowchart TB
  subgraph Host["单机（D-02）"]
    N["Nginx<br/>TLS 终止 / 静态 / 反代"]
    API["FastAPI API<br/>uvicorn"]
    W["发布 Worker<br/>同代码库独立进程"]
    DB[("MySQL 8.0")]
    REL["/srv/cms/releases<br/>不可变快照"]
    CUR["/srv/cms/releases/current<br/>符号链接"]
    MEDIA["/srv/cms/media"]
    ADMIN["/srv/cms/admin/current"]
  end
  U1["运营 / 编辑"] -->|HTTPS admin| N
  U2["访客"] -->|HTTPS www| N
  N -->|"/api/v1 /public/v1 /healthz"| API
  N -->|"管理端静态"| ADMIN
  N -->|"公开站点静态"| CUR
  N -->|"/media"| MEDIA
  API --> DB
  W --> DB
  W --> REL
  REL --- CUR
  API --> MEDIA
  BK["备份与监控（主机外）"] -.-> DB
  BK -.-> REL
  BK -.-> MEDIA
```

**请求路径**：

1. 编辑访问 `https://admin.example.com`，Nginx 返回管理端静态文件；管理端调用同域 `/api/v1/*`，Nginx 反向代理到 `127.0.0.1:8000`，Cookie 会话与 CSRF 均按 spec 4.3 处理。
2. 访客访问 `https://www.example.com`，Nginx 直接返回 `current` 快照中的静态文件；页面不依赖 API 运行时。媒体优先由独立域名 `https://media.example.com` 提供（AC-SEC-14），`/public/v1/*` 在同一域名下反向代理到 API，作为公开只读投影（可缓存、仅返回已激活快照）。
3. 健康检查访问 `https://admin.example.com/healthz` 或内网 `http://127.0.0.1:8000/healthz`。生产环境的 `/docs` 已由应用关闭，`/openapi.json` 仍存在，需在 Nginx 层限制（见 6.2）。
4. `/public/v1/*` 是当前已激活发布快照的只读投影，供验收、CDN 缓存层或外部 SSG 使用；它不是新批次构建的数据来源（见 3.2）。它与公开站点同域，CSP `connect-src 'self'` 成立；若后续迁到独立 `api.example.com`，必须同步更新 CSP 与 CORS。
5. 编辑/审核打开预览链接时，`CMS_PREVIEW_BASE_URL=https://www.example.com/preview` 指向同域 `/preview/{resource_type}/{resource_id}`；Nginx 必须把 `/preview/` 反向代理到 API，不能让它落到静态根。预览响应由 API 下发严格 CSP、`no-store`、`no-referrer`、`nosniff`，入口层只补 HSTS/Permissions-Policy/`X-Robots-Tag`（见 6.2/6.3）。

**进程**：

| 进程 | 启动方式 | 监听 | 说明 |
| --- | --- | --- | --- |
| Nginx | 系统服务 | `0.0.0.0:80/443` | 仅它对外暴露；应用端口不直接公开。 |
| API | systemd，`uvicorn app.main:app --app-dir backend --host 127.0.0.1 --port 8000 --workers 2 --proxy-headers --forwarded-allow-ips=127.0.0.1` | `127.0.0.1:8000` | `--workers` 数量按 CPU/内存压测调整；每个进程独立连接池；代理头只信任本机 Nginx（见 4.6）。 |
| Worker | systemd，`cd /srv/cms && PYTHONPATH=backend python -m app.cms.publishing.worker` | 不监听端口 | 只连接 MySQL 与发布/媒体目录；不与 API 共用进程。 |
| MySQL | 系统服务或容器 | `127.0.0.1:3306` / 私网 | 不对公网开放；`utf8mb4`、UTC、InnoDB。 |

**单机进程注意**：`uvicorn --workers 2` 已经是多进程，不能使用进程内内存保存会话或限流；会话按 data-model 3.3 入库，登录/公开读取/预览限流与 5 秒公开缓存必须在 M5 安全验收前切到共享存储（D-11，见 4.6.3）。单 systemd 单元重启不是零停机，M5 接受短暂中断；若要求零停机，使用 graceful reload 或双槽位部署。

**目录与权限（建议值，D-15）**：

| 路径 | 权限 | 用途 |
| --- | --- | --- |
| `/srv/cms/releases/<release_id>/` | `cms` 可写；Nginx 只读 | 每次发布的不可变快照，永不原地覆盖。 |
| `/srv/cms/releases/current` | 指向 `releases/<release_id>` 的符号链接 | 线上公开站点根目录；与 Worker 的 `CMS_RELEASE_ROOT/current` 一致，是 `current` 指针的唯一事实来源。 |
| `/srv/cms/media/` | API/Worker 可写；Nginx 只读 | M2 起上传的图片与 PDF。 |
| `/srv/cms/admin/<build_id>/` | 部署用户可写；Nginx 只读 | 管理端每次构建的版本目录；保留上一版本用于回滚。 |
| `/srv/cms/admin/current` | 指向 `admin/<build_id>` 的符号链接 | 管理端根目录；部署时原子切换。 |
| `/etc/cms/cms.env` | `root:cms 0640` | 生产环境变量，不写入镜像与仓库。 |
| `/var/log/cms/` | `cms` 可写 | 应用与 Worker 日志，交给 logrotate/采集器。 |

> `current` 指针的规范路径统一为 `/srv/cms/releases/current`（`CMS_RELEASE_ROOT` 默认 `/srv/cms/releases` 下的 `current`），与发布 Worker 的切换代码一致。`deploy/nginx/*.example` 直接 root 到该路径，不再维护 `/srv/cms/current` 二级链接；若旧脚本暂时仍引用 `/srv/cms/current`，只能把它作为指向 `/srv/cms/releases/current` 的临时别名，不能成为第二个事实来源。

**Nginx 路由建议**：

| 主机 / 路径 | 配置要点 |
| --- | --- |
| `www.example.com /` | `root /srv/cms/releases/current`；`try_files $uri $uri/index.html =404`；HTML 短缓存，带哈希静态资源长缓存。 |
| `media.example.com /`（推荐） | `root /srv/cms/media/`；按扩展名/MIME 返回 Content-Type；PDF 使用 `Content-Disposition: attachment`；无扩展名或未知类型按 `application/octet-stream` 处理；所有响应带 `X-Content-Type-Options: nosniff`（见 6.3、`deploy/nginx/site.conf.example`）。 |
| `www.example.com /media/`（临时同域回退） | `alias /srv/cms/media/`；响应头与独立媒体域一致；不能因为同域而省略 nosniff/PDF 下载头；媒体域可用后移除该 location。 |
| `www.example.com /public/v1/` | 反向代理到 API；公开只读、仅返回已激活快照；按 3.3 配置短缓存；与公开站点同源，CSP `connect-src 'self'` 成立。代理层先隐藏 API 的 `X-Content-Type-Options`/`Referrer-Policy`，再由 `/public/v1/` 专用片段（`deploy/nginx/public-api-headers.conf`）统一注入：每个响应只保留一份同名头，且 `Referrer-Policy` 固定为 `no-referrer`；不能使用标准片段，否则 `strict-origin-when-cross-origin` 会放宽 API 策略。 |
| `www.example.com /preview/` | 反向代理到 API，供 `CMS_PREVIEW_BASE_URL=https://www.example.com/preview` 使用；不落在静态根。预览响应由 API 下发严格 CSP、`no-store`、`no-referrer`、`nosniff`；Nginx 只补 HSTS/Permissions-Policy/`X-Robots-Tag`，不重复 CSP（见 6.2/6.3）。 |
| `admin.example.com /` | `root /srv/cms/admin/current`；SPA 回退 `try_files $uri /index.html`；HTML `Cache-Control: no-store`；部署只切换 `current` 符号链接，不原地覆盖。模板见 `deploy/nginx/admin.conf.example`，安全头使用管理端专用片段。 |
| `admin.example.com /api/v1/` | 反向代理到 `127.0.0.1:8000`；透传 `X-Request-ID`、`X-CSRF-Token`、`Idempotency-Key`；`client_max_body_size 12m`（略高于应用 multipart 11 MiB，确保应用返回统一 413；Nginx 兜底 413 JSON 见 6.3）。 |
| `admin.example.com /healthz` | 反向代理到 API；也可仅供内网/探针使用。 |
| `admin.example.com /docs`、`/redoc` | 生产环境应用已返回 404，边缘再显式拒绝。 |
| `admin.example.com /openapi.json` | 应用仍暴露；建议 Nginx `deny all` 或仅允许内网/CI。 |

**单机限制与可用性签收**：主机、MySQL 或磁盘任一故障都会中断服务；单机不满足 spec 第 12 章的 99.9% 可用性目标。MVP 不承诺 99.9% SLA，建议目标为月度可用性 ≥ 99.0%（不含计划维护）、RTO ≤ 2 小时、RPO ≤ 15 分钟；该偏差需产品/运维在 M5 上线前书面签收，并写入 spec 的 M5 退出条件（B-05）。正式 99.9% 需要 2.3 的冗余拓扑，或至少托管数据库 + 冗余入口 + 快速恢复演练。

### 2.3 可扩展拓扑

可扩展拓扑把无状态 API、发布构建、数据库与静态内容分别扩展；关键是保持“数据库指针是唯一事实来源”，文件系统/对象存储的 `current` 只做幂等同步。

```mermaid
flowchart TB
  CDN["CDN / WAF"] --> LB["负载均衡 / TLS"]
  LB --> A1["FastAPI API 1"]
  LB --> A2["FastAPI API 2"]
  LB --> ADM["管理端静态源"]
  A1 --> DB[("MySQL 8.0 主库<br/>HA / 托管")]
  A2 --> DB
  W1["Worker 1"] --> DB
  W2["Worker 2"] --> DB
  W1 --> OS[("对象存储<br/>releases/")]
  W2 --> OS
  OS --> CDN
  A1 --> MEDIA[("对象存储 / 媒体域名")]
  A2 --> MEDIA
  MEDIA --> CDN
  LOG["集中日志 / 指标 / 告警"] --- A1
  LOG --- A2
  LOG --- W1
  RL["共享限流存储"] --- A1
  RL --- A2
```

**前置条件**：

1. **API 无状态**：会话存 `user_sessions` 表（M1 实现，对应 data-model 3.3 的会话设计），不在本机内存保存登录态；所有实例使用同一个 `CMS_SECRET_KEY`；IP/全局限速当前是进程内滑动窗口，必须切共享存储（D-11），不能退化为单实例内存限速（AC-SEC-16）。
2. **媒体与产物外置**：媒体从本地目录切到对象存储/媒体域名（spec A-05）；发布产物上传对象存储的不可变前缀，`current` 用版本清单或前缀指针表达。
3. **Worker 池**：多个 Worker 通过 `SELECT ... FOR UPDATE SKIP LOCKED` 与 `job_runs` 租约竞争，`lease_generation` 阻止失去租约的旧进程写回；产物目录按 `release_id` 唯一，不能共享可变目录。
4. **数据库**：托管 MySQL 8.0+，开启自动备份与 binlog/PITR；应用连接主库。若未来引入只读副本，发布指针与发布状态必须读主库，不能读有延迟的副本。
5. **管理面**：管理端使用独立域名，叠加 VPN、IP 白名单或 WAF；管理端 HTML 不进 CDN 缓存。
6. **入口**：CDN 只缓存公开站点与公开只读接口；登录、管理 API 与 `/healthz` 不缓存。

### 2.4 单机与可扩展的取舍

| 维度 | 单机拓扑 | 可扩展拓扑 |
| --- | --- | --- |
| 初始成本 | 低：一台主机 + 本地 MySQL | 高：LB、托管数据库、对象存储、CDN、监控 |
| 运维复杂度 | 低，但备份/恢复/升级都在同一台机器 | 高，需要基础设施与发布平台能力 |
| 可用性 | 单点故障；MVP 目标 99.0%（建议，需签收），不承诺 99.9% | 可消除应用与静态层单点；数据库仍是关键依赖；目标 99.9% |
| 扩展方式 | 纵向升配；发布构建与 API 抢 CPU/磁盘 | API 水平扩展、Worker 水平扩展、CDN 分担流量 |
| 发布构建 | Worker 与 API 同机，构建可能影响管理端延迟 | 独立 Worker 池，构建资源与在线服务隔离 |
| 故障半径 | 主机级故障影响全部能力 | 单实例故障由 LB 摘除；需处理跨实例一致性 |
| 适用阶段 | M5 首发、中小站点、预算有限 | 有明确 SLA、流量增长或需要独立扩展发布能力 |

**建议**：M5 首次上线按单机落地，但所有接口与 Worker 设计保持“可迁移到对象存储/多实例”的边界（会话入库、租约入库、产物不可变、指针 CAS）；当业务要求 99.9% 可用性或发布构建影响在线延迟时，按 2.3 迁移。

## 3. 发布流程

### 3.1 发布状态与端到端步骤

发布批次状态（SM-002）：`queued → running → succeeded | failed`；租约过期可回到 `queued`；`failed` 只能通过重试接口重新入队。终态批次不可回退。

```mermaid
sequenceDiagram
  participant E as 编辑
  participant API as FastAPI
  participant DB as MySQL
  participant W as 发布 Worker
  participant FS as 产物存储
  participant N as Nginx / CDN
  E->>API: POST /api/v1/publishing/releases<br/>Idempotency-Key
  API->>DB: 同一事务写 releases(queued) + outbox_events
  API-->>E: 202 Accepted + release_id
  W->>DB: SELECT ... FOR UPDATE SKIP LOCKED 领取 outbox
  W->>DB: 写 job_runs(lease_owner, lease_until, lease_generation)
  W->>DB: 读取 approved 修订、站点配置与导航
  W->>DB: 冻结 release_items 与 snapshot_manifest
  W->>FS: 写入 releases/{release_id}/ 不可变产物
  W->>DB: CAS publish_slots.version 切换 current_release_id（activation_state=pending）
  alt CAS 成功
    W->>FS: 原子同步 current 指针并校验哈希
    W->>DB: activation_state=active、release=succeeded、内容 published_revision 更新
    N-->>N: 静态与 /public/v1 切到新快照
  else CAS 失败（0 行）
    W->>DB: release=failed，current 不变
  end
```

按 spec 7.6 与 `docs/data-model.md` 7.4/7.5，落地顺序统一如下。**数据库 CAS 是唯一提交点，文件系统/CDN 指针是派生物；`/public/v1/*` 只暴露 `activation_state='active'` 的快照。** spec 7.6 与 data-model 7.5 的原文顺序需按本节同步修订（B-02）：

1. 编辑调用 `POST /api/v1/publishing/releases`（**API-047**；API-046 是 `listReleases`），必须携带 `Idempotency-Key`（spec A-17）。服务端在**同一数据库事务**写入 `releases(status=queued, base_slot_version=publish_slots.version)` 与 `outbox_events(event_type=release.requested)`，返回 202。24 小时内相同幂等键映射到同一 `release_id`，重复提交不重复构建。
2. Worker 用 `SELECT ... FOR UPDATE SKIP LOCKED` 领取 outbox 任务，在 `job_runs` 写入 `lease_owner`、`lease_until`、递增的 `lease_generation`；`UNIQUE (site_id, kind, idempotency_key)` 防止同一批次重复执行。
3. Worker 重新读取所有 `approved` 且 `approved_revision_id = current_revision_id` 的内容、站点配置与导航，冻结到 `release_items.snapshot`，生成 `snapshot_manifest` 与 `snapshot_hash`。
4. 在 `releases/<release_id>/` 构建不可变产物：页面/文章 HTML、`sitemap.xml`、`robots.txt`、重定向规则、静态资源与产物清单。历史批次目录绝不覆盖。
5. **数据库 CAS**：`UPDATE publish_slots SET current_release_id = :release_id, version = version + 1 WHERE version = :base_slot_version`。受影响 1 行 → 批次 `activation_state='pending'`、保持 `status='running'`；0 行 → 批次 `failed`（陈旧发布），线上不变。此时数据库指针已指向新批次，但公开 API 和静态入口都还不暴露它。
6. **指针同步**：先校验 `release_artifacts.sha256` 与产物清单一致，再将 `current` 符号链接/CDN 清单原子指向新快照；切换后复核指针与哈希。切换前再次校验 `publish_slots.current_release_id` 仍等于本批次；若已被更新批次顶掉，停止切换并把本批次标为 `failed`，不得覆盖新指针。符号链接/对象前缀切换本身是原子的，Nginx/CDN 只会完整服务旧或新快照。
7. **active 确认**：指针校验通过后，在事务中把 `releases.status='succeeded'`、`activation_state='active'`，并更新内容 `published_revision`。`/public/v1/*` 只查询 `status='succeeded' AND activation_state='active'` 的批次，并按 `finished_at`（同值按 id）取最近一个；历史 active 标记不参与服务。因此只有本步骤提交后才返回新快照。
8. **一致性窗口与修复 SLA**：静态入口在步骤 6 后服务新快照，公开 API 在步骤 7 后服务新快照；两侧都只提供完整快照，不会混合文件。步骤 5→7 目标 ≤ 60 秒；`pending` 超过 60 秒告警、超过 5 分钟按异常处理；`activation_state='unknown'` 由核对任务在 5 分钟内修复：先核对 `current` 指针与 `current_release_id`/artifact hash 一致才置 `active`，不一致则幂等完成指针同步，无法完成时标 `failed`、回退数据库指针并告警；禁止直接把 `active` 置上或伪造状态。
9. **并发约束**：同一 slot 同一时间只应存在一个 pending 激活。M3 应通过 `publish_slots` 行锁/激活锁，或在 pending 期间把新发布排队/拒绝来保证；若允许并发，则每次指针切换与 active 更新都必须校验 `current_release_id`，旧批次不得覆盖新指针。
10. 任一步失败：批次 `status` 记录 `failed`，`activation_state` 记录 `pending`/`unknown`，并写脱敏摘要（不写堆栈/秘密）；静态入口保持旧快照（指针未切换）或完整新快照（已切换但 active 失败），`/public/v1/*` 在 active 前继续返回上一 active 批次；按 3.5 的重试策略处理。
11. 租约到期未续租：其他 Worker 可接管；旧 Worker 的写回必须同时满足 `lease_generation`、`status='running'` 与最新资源版本，否则丢弃。
12. 重试：`POST /api/v1/publishing/releases/{release_id}/retry`（API-061）只允许 `failed` 批次回到 `queued`，复用原内容选择，产生新的执行记录与独立产物目录；自动重试与死信边界见 3.5。
13. 下线：`POST /pages/{id}/unpublish` 或 `/articles/{id}/unpublish` 把内容置为 `offline`，同事务创建 `trigger=unpublish` 的新批次；Worker 构建一份不含目标路径的新快照并走同一 CAS，历史快照保留。
14. 回滚：`POST /api/v1/publishing/rollback`（API-049）指定一个 `succeeded` 批次，创建 `trigger=rollback` 的新批次，复用目标 `release_items/artifacts` 与路径清单，经新的 CAS 激活；不重新构建内容，不修改历史批次。回滚同样遵循步骤 5–8 的 pending/active 协议。

> **需求决策**：以本节的“DB CAS → 指针同步 → active 确认”为唯一激活协议，`/public/v1/*` 只暴露 active 快照；要求同步修订 `docs/spec.md` 7.6 与 `docs/data-model.md` 7.5（原文把指针切换与数据库状态更新写在同一步，缺少 `pending/active` 门控）。若 M3 设计评审不接受该协议，应在 B-02 中记录替代方案（例如显式 `serving_release_id`）并补故障注入测试，不能保留两套顺序。


### 3.2 SSG 构建

**当前实现（PR #25 合入后）**：公开站点由 `web/site` 完成 Vite 客户端构建、SSR 构建与 `scripts/prerender.mjs` 预渲染：按发布快照逐路由写出 `index.html` 与 `page-data.json`，并生成 `404.html`、`sitemap.xml`、`robots.txt`、`redirects.json`，客户端启动时对预渲染内容做 hydration。构建脚本分两条路径，发布口径必须区分：

| 脚本 | 行为 | 快照来源 | 允许用途 |
| --- | --- | --- | --- |
| `build` | 对客户端与 SSR 构建都显式设置 `CMS_SITE_ALLOW_DEMO_SNAPSHOT=true`，再执行 prerender | 未配置 `CMS_SITE_SNAPSHOT` 时回退 `web/site/fixtures/demo-release.json` | 本地开发、CI 构建验证；**不得用于生产发布** |
| `build:release` | 不设置任何演示放行开关，直接执行客户端构建 → SSR 构建 → prerender | 只读 `CMS_SITE_SNAPSHOT`；缺失或文件不可读时 `resolveSnapshotSource` 抛 `SnapshotSourceError`，命令非 0 退出，**不回退演示快照** | 生产/发布构建（唯一允许的路径） |

生产构建必须在 `web/` 下执行 `build:release`，并显式提供该发布批次的快照文件：

```bash
cd web
rm -rf site/dist  # build:release 不会在失败时清理旧产物，必须从干净 dist 开始
CMS_SITE_SNAPSHOT=/path/to/release-snapshot.json \
CMS_SITE_BASE_URL=https://www.example.com \
  pnpm --filter @cms/site build:release
```

等价写法是在 `web/site/` 下执行 `CMS_SITE_SNAPSHOT=... pnpm build:release`；相对路径按脚本工作目录 `web/site` 解析，建议始终使用绝对路径。`web/package.json` 没有聚合的 `build:release` 别名，`pnpm build` 会递归执行各包的默认 `build`，其中 `@cms/site` 走演示快照，因此**生产构建禁止使用 `pnpm build`**，也不得通过 `CMS_SITE_ALLOW_DEMO_SNAPSHOT=true` 让 `build:release` 回退。

脚本本身没有清理 `dist` 的步骤：`CMS_SITE_SNAPSHOT` 缺失或不可读时，`vite.config.ts` 在加载配置阶段即失败（尚未进入 Vite 构建），已有 `dist` 会原样保留；快照 JSON 非法或结构校验失败时，客户端与 SSR 构建已经完成，`dist` 会残留部分产物。因此每次生产构建前都必须删除 `web/site/dist`（或在干净工作区构建），构建失败后不得上传 `dist`。

**构建期变量**：

| 变量 | 必填 | 作用 | 生产约束 |
| --- | --- | --- | --- |
| `CMS_SITE_SNAPSHOT` | 是 | 发布批次导出的内容快照 JSON 路径；结构同 `web/site/fixtures/demo-release.json`（`release_id`、`site`、`channels`、`items`、`redirects`、`sitemap`，其中 `items` 来自该批次 `release_items.snapshot`，只含已发布内容） | 必须指向目标批次且可读；缺失、路径错误或 JSON 非法都让构建失败；禁止用 fixtures 代替真实快照 |
| `CMS_SITE_BASE_URL` | 否 | 覆盖站点域名，用于 canonical、`sitemap.xml`、`robots.txt` 的绝对地址；留空时由快照 `site.domain` 推导 | 生产使用正式 `https://` 域名；产物中出现 `localhost` 会被 prerender 校验拒绝 |
| `CMS_PUBLIC_API_BASE_URL` | 否 | 设置后构建期改用公开 API 仓储（`/public/v1/*`），不设置则读取发布快照 | 仅在公开端 API 可用且可缓存时启用；仍必须提供 `CMS_SITE_SNAPSHOT` 通过 fail-fast 校验 |
| `CMS_SITE_ALLOW_DEMO_SNAPSHOT` | 否 | `true` 时允许构建回退演示快照 | **生产构建禁止设置**；出现即视为构建口径错误，部署 smoke 应拒绝该版本 |

`CMS_SITE_SNAPSHOT` 由活动批次导出：

```bash
python scripts/export_release_snapshot.py --output /srv/cms/deploy/content.json
CMS_SITE_SNAPSHOT=/srv/cms/deploy/content.json pnpm --filter @cms/site build:release
```

导出器只读 active release 的 `content.json` artifact，校验 SHA-256/大小后原子写出；
不创建新 release/job/outbox 事件。

无论由部署 workflow 还是 M3 Worker 触发，公开站点的生产产物只能来自 `build:release` + 该批次快照；`pnpm build` 的演示产物不得上传、不得写入 `current` 指针。产物上传、校验与指针切换仍按 3.3 和 3.1 的激活协议执行。

**M3 整站构建**：Worker 复用同一 SSR 渲染思路，为每个页面/文章生成 HTML，并生成 `sitemap.xml`、`robots.txt`、重定向规则与资源清单。构建数据来源需要明确：

- spec 7.6 与 data-model 7.5 规定 Worker 直接读取 `approved` 修订、站点配置与导航，并冻结为 `release_items.snapshot`；HTML 必须来自这些冻结数据，不能读取草稿表的“当前值”。
- data-model 第 11 章规定 `/public/v1/*` 只返回**当前已激活快照**，因此不能用公开端读取一个尚未激活的新批次。如果 M3 选择通过内部只读接口取数，该接口必须只在 Worker 内网可达并复用同一仓储；这是实现细节，需在 M3 设计评审确认。
- 公开端只读模型用于验收、缓存层或外部 SSG；它与 Worker 构建数据的区别必须在实现中保持，避免“发布前内容泄漏”或“新批次读到旧快照”。

**产物内容**：

| 产物 | 生成者 | 说明 |
| --- | --- | --- |
| 页面/文章 HTML | Worker | 每个公开路径一个文件；包含 SEO meta、canonical、JSON-LD。 |
| `sitemap.xml` | Worker | 只包含当前快照中已发布内容（AC-019）。 |
| `robots.txt` | Worker | 包含 sitemap 地址；预览与管理路径统一 Disallow。 |
| 重定向规则 | Worker | 随批次冻结；公开端 `GET /public/v1/redirects` 读取快照；生成时禁止链式与循环（spec §8.4 / AC-020）。 |
| 静态资源 | Worker / 站点构建 | Vite 带哈希资源；每个快照自包含，避免回滚后引用被覆盖的资源。 |
| 产物清单 | Worker | 每个文件的路径、sha256、大小，对应 `release_artifacts`；激活前完成写入。 |

**性能约束**：spec 第 12 章要求 500 页规模发布构建 ≤ 120 s。Worker 的并发度、模板缓存与磁盘 I/O 需在 M5 压测中验证；单机部署时构建会与 API 争抢 CPU/磁盘，建议限制 Worker 并发、使用 `nice`/cgroup，并把发布安排在低峰期。

### 3.3 产物上传与缓存刷新

**本地文件系统（MVP）**：

1. Worker 写入临时目录 `releases/.tmp-<release_id>-<attempt>/`，完成后 `fsync` 并原子 `rename` 为 `releases/<release_id>/`；中途失败只清理临时目录，不影响历史批次。
2. 写入完成后抽样或全量比对 `release_artifacts.sha256` 与磁盘文件；失败则停止激活并标记 `failed`/`unknown`，不执行 CAS、不切换指针。
3. 校验通过后执行 3.1 第 5 步的数据库 CAS。
4. CAS 成功后原子替换符号链接：先创建 `current.tmp` 指向新目录，再 `mv -T current.tmp current`；Nginx 每个请求解析符号链接，无需 reload。切换后复核 `current` 指向与 `current_release_id` 一致。
5. 清理：按保留策略删除过期批次目录；`current`、最近成功批次与回滚目标不得删除。清理任务必须幂等并可重入。

**对象存储 + CDN（演进）**：

1. 产物上传到不可变前缀 `releases/<release_id>/`，设置正确 Content-Type；上传完成后逐项校验 ETag/sha256，失败不进入激活。
2. 校验通过后执行数据库 CAS（3.1 第 5 步）；成功后更新对象存储/CDN 的 `current` 清单（版本文件或键前缀），再执行 active 确认（3.1 第 7 步）。
3. 刷新缓存：只清除 HTML 入口、`sitemap.xml`、`robots.txt` 与重定向清单；带内容哈希的静态资源长期缓存，不需要清除。
4. 刷新失败可重试；HTML 使用短 TTL（建议 60 s，按业务调整）作为兜底，避免 CDN 长期返回旧页面。刷新任务必须幂等并记录 release_id；超过 5 分钟未成功告警。
5. 旧前缀按保留策略清理；回滚目标与当前批次不得清理。

**缓存头建议**：

| 资源 | `Cache-Control` | 说明 |
| --- | --- | --- |
| 公开 HTML | `public, max-age=60, must-revalidate` | 短缓存 + 回源；CDN 刷新失败时最多旧 60 s。 |
| 带哈希静态资源 | `public, max-age=31536000, immutable` | 内容寻址，可长期缓存。 |
| `sitemap.xml` / `robots.txt` | `public, max-age=300` | 发布后主动刷新。 |
| 管理端 `index.html` | `no-store` | 避免旧壳引用已删除的 chunk。 |
| 管理端带哈希资源 | `public, max-age=31536000, immutable` | 版本化资源。 |
| 管理 API | `no-store` | spec 10.1 要求；M5 上线前验证实现。 |
| 公开只读 API | `public, max-age=60` | 可按站点/CDN 策略调整。 |

**激活时间与用户可见时间**：数据库 CAS 与 `current` 指针切换通常在秒级完成；Nginx 符号链接切换即时可见，CDN 场景受 HTML TTL/刷新影响，用户可见时间 = 激活时间 + 刷新/缓存延迟（最长约 60 秒）。发布/回滚的 SLO 必须按“用户可见”口径记录；刷新失败要告警并在 5 分钟内重试，超过 10 分钟升级人工。回滚“秒级完成”指激活与指针切换，不代表 CDN 边缘已全部更新。

### 3.4 失败、重试与回滚

| 场景 | 处理 | 线上影响 | 恢复动作 |
| --- | --- | --- | --- |
| 构建报错（模板、磁盘、依赖） | 按 3.5 分类：瞬时错误自动重试，构建/校验错误立即 `failed`；记录脱敏摘要 | 无，`current` 不变 | 修复后调用 retry，生成新尝试与新目录 |
| CAS 版本冲突（已有更新批次激活） | 本批次 `failed`，不覆盖指针 | 无 | 由最新批次胜出；必要时对新批次重试 |
| 租约丢失/Worker 崩溃 | 其他 Worker 在 `lease_until` 后接管；旧代际不能写回 | 无 | 新 Worker 继续；核对 `job_runs` 与 `activation_state` |
| 指针同步失败（符号链接/CDN 清单） | 数据库 CAS 已提交，但指针未切换；`activation_state=pending/unknown` | 静态与公开 API 仍为旧 active；若指针已切换但 active 失败，则静态新、公开 API 旧，二者都是完整快照 | 核对任务按数据库指针修复，5 分钟 SLA；CDN 重试刷新 |
| 产物校验失败（sha256 不匹配） | 阻止激活或标记异常 | 无（未激活） | 重新构建；不要手改历史目录 |
| 磁盘满/对象存储限流 | 批次失败或退避重试 | 无 | 扩容/清理过期批次后重试 |
| 数据库不可用 | 无法创建/激活批次；发布排队 | 线上静态站点可继续服务 | 恢复数据库后重试；检查 outbox 积压 |
| 自动重试耗尽 | outbox/job 标记 `failed`，发布 `failed`，告警 | 无，`current` 不变 | 人工排查后通过 API-061 重试；不得无限自动重试 |

**内容回滚**：

- 只允许回滚到 `succeeded` 批次；创建新的 `trigger=rollback` 批次，复用目标快照的 `release_items/artifacts`，通过新的 CAS 激活；数据库/指针激活是秒级，用户可见时间仍受 CDN 刷新影响（最长约 60 秒），不重新渲染。
- 回滚请求同样必须带 `Idempotency-Key`；24 小时内重复提交返回同一批次，不产生重复回滚。
- 回滚后各内容的 `published_revision` 更新为目标快照中的值；历史批次与产物保留。
- 若目标产物损坏或丢失，先校验 `release_artifacts.sha256`；无法恢复时按冻结的 `release_items.snapshot` 重新构建一个**新批次**，不要覆盖原批次目录或伪造成功状态。

**保留策略**：至少保留当前批次、最近若干成功批次与仍在引用的回滚目标；`release_artifacts`、`job_runs`、审计日志不随产物清理而删除。具体保留数量按磁盘容量与合规要求确定（假设 D-10）。

### 3.5 Worker 运行与租约细节

- **领取**：单事务内 `SELECT ... FOR UPDATE SKIP LOCKED` 选可领取的 outbox 行，更新为 `claimed`，同时写/更新 `job_runs`。`idempotency_key` 由 `release_id + kind` 等业务键生成，唯一约束防重复。
- **租约与超时**：M3 默认租约 240 s，为 500 页构建 120 s SLA 的两倍；超过 240 s 的异常构建由过期恢复逻辑接管并重跑，续租心跳在 M5 根据实际构建分布评估。
- **写回保护**：所有业务写回同时校验 `lease_generation`、`status='running'`、`expected_resource_version`；任一不匹配就放弃写回并记录日志，不能覆盖新执行。
- **优雅退出**：收到 SIGTERM 后停止领取新任务，尽量在租约内完成当前批次；超时则释放租约退出，由其他 Worker 接管。不要强行把 `running` 改成 `succeeded`。
- **核对任务**：定期处理过期租约、`activation_state=unknown`、长期 `pending` 的 outbox、孤立临时目录与超保留期产物；核对逻辑必须幂等。
- **可观测字段**：每次执行记录 `release_id`、`job_run_id`、`attempt`、`lease_generation`、开始/结束时间、耗时、失败摘要与产物哈希；指标见 5.3。

**自动重试与死信策略**（M3 实现要求；当前代码未实现，配置名见 4.3）：

| 错误类别 | 自动重试 | 上限与退避 | 终态 / 人工介入 |
| --- | --- | --- | --- |
| 领取、租约、数据库瞬时错误（死锁、锁等待、连接闪断） | 是 | `outbox_events.attempt` 与 `job_runs.attempt` 均 ≤ 5；退避 30 s / 2 min / 10 min / 30 min / 2 h，带抖动 | 超限后 outbox `failed`、发布 `failed`、告警；人工通过 API-061 重试 |
| 对象存储/CDN 5xx、限流 | 是 | 同上；每步必须幂等，先查已写入的唯一目录/指针再重试 | 超限后 `failed` + 告警 |
| 构建、模板、schema、校验、权限错误 | 否 | — | 立即 `failed` + 告警；修复后人工 retry |
| 构建超时（`CMS_BUILD_TIMEOUT_SECONDS`） | 是（最多 1 次） | 清理临时目录后按退避重试一次 | 仍失败 → `failed` |
| 租约丢失 | 是（其他 Worker 接管） | 计入 attempt；旧代际写回一律丢弃 | 超过 5 次 `failed` |
| 外部非幂等动作结果未知 | 先查询唯一目录/指针状态，不盲目重发 | — | 人工核对后决策 |

- 死信边界：`outbox_events.status='failed'` 或 `releases.status='failed'` 均为死信，保留记录与脱敏错误，不自动无限重试；告警必须包含 `release_id`、`job_run_id`、`attempt` 与最后错误码。
- 人工重试：API-061 只接受 `failed` 批次；每次重试产生新的 `job_runs`/outbox 记录（dedupe key 带尝试序号）和独立产物目录，不复用失败目录。
- 故障注入测试至少覆盖：构建失败、租约过期接管、指针同步失败、active 更新失败、重试耗尽；断言指针同步失败时 `current` 不变，active 失败时静态为完整新快照且公开 API 保持旧 active，告警与修复 SLA 生效（B-02）。

### 3.6 Worker 部署约束

1. **同代码库、同版本**：API 与 Worker 从同一提交/镜像构建，避免 Worker 生成与 API 契约不一致的产物。
2. **迁移先行**：部署顺序为数据库迁移 → API → Worker；滚动发布期间旧 Worker 可能仍在运行，迁移必须向后兼容（expand/contract），不能删除旧代码仍读取的列。
3. **不与 API 争资源**：单机部署时通过 cgroup/nice 限制 Worker CPU 与 I/O；构建期间监控 API p95，必要时把发布移到低峰或拆分到独立主机。
4. **不监听公网端口**：Worker 没有 HTTP 入口；仅需数据库、发布目录/对象存储与日志采集的出站权限。
5. **版本可见**：建议在发布批次备注或审计中记录 Worker 版本，便于排查“同一内容不同产物”的问题；当前数据模型没有独立字段，落地时确定承载位置。

## 4. 配置与密钥

### 4.1 已实现的环境变量

配置由 pydantic-settings 读取，前缀 `CMS_`，同时读取工作目录下的 `.env`。生产环境建议只注入真实环境变量，`.env` 文件仅用于本地开发；如保留文件，权限必须为 `0600`/`0640` 且属主为运行用户。

| 变量 | 默认值 | 作用与约束 | 状态 |
| --- | --- | --- | --- |
| `CMS_ENV` | `dev` | `dev` / `test` / `prod`；`prod` 关闭交互式文档并触发安全校验 | 已实现 |
| `CMS_SERVICE_NAME` | `cms-site-backend` | `/healthz` 返回的服务名 | 已实现 |
| `CMS_API_PREFIX` | `/api/v1` | 管理端前缀；路由当前硬编码 `/api/v1`，该字段尚未接线 | 已实现字段，未接线 |
| `CMS_PUBLIC_PREFIX` | `/public/v1` | 公开端前缀；公开端已实现，但路由仍硬编码 `/public/v1`，该字段尚未接线 | 已实现字段，未接线 |
| `CMS_SITE_ID` | `00000000-0000-4000-8000-000000000001` | 单站点上下文（spec A-01）；认证/内容/媒体服务按该 ID 过滤，生产应显式设置稳定值 | 已实现 |
| `CMS_DATABASE_URL` | `mysql+pymysql://cms:cms@127.0.0.1:3306/cms` | SQLAlchemy 连接串；生产必须替换默认凭据 | 已实现 |
| `CMS_SECRET_KEY` | 进程内随机生成 | 会话与预览令牌签名；生产必须显式设置且 ≥ 32 字符 | 已实现 |
| `CMS_SESSION_COOKIE_NAME` | `cms_session` | 会话 Cookie 名 | 已实现 |
| `CMS_SESSION_TTL_SECONDS` | `28800` | 会话有效期（8 小时） | 已实现 |
| `CMS_COOKIE_SECURE` | `false` | 生产必须为 `true`，否则拒绝启动 | 已实现 |
| `CMS_COOKIE_HTTPONLY` | `true` | 生产必须保持 `true` | 已实现 |
| `CMS_COOKIE_SAMESITE` | `lax` | `lax` / `strict` / `none`；`none` 必须配合 Secure | 已实现 |
| `CMS_PREVIEW_TOKEN_TTL_SECONDS` | `1800` | 预览令牌有效期（30 分钟） | 已实现 |
| `CMS_ACTION_RATE_LIMIT` | `30` | 上传、发布、预览创建的单主体/窗口操作上限 | 已实现 |
| `CMS_ACTION_RATE_WINDOW_SECONDS` | `60` | 上传、发布、预览创建共享限流窗口 | 已实现 |
| `CMS_PUBLIC_AUDIT_SAMPLE_PERCENT` | `10` | 公开读取访问审计采样比例；0 关闭、100 全量 | 已实现 |
| `CMS_AUDIT_RETENTION_DAYS` | `180` | 审计清理保留天数；配置下限为 180 | 已实现 |
| `CMS_AUDIT_CLEANUP_DATABASE_URL` | 空 | 可选独立清理账号连接串；为空时使用应用连接 | 生产建议独立账号 |
| `CMS_UPLOAD_MAX_BYTES` | `10485760` | 单文件上传上限（10 MiB）；multipart 请求体上限为该项 + `CMS_MULTIPART_OVERHEAD_BYTES`（默认 11 MiB） | 已实现 |
| `CMS_JSON_MAX_BYTES` | `1048576` | 非 multipart 的 `/api/v1` JSON 请求体上限（1 MiB），由 `RequestBodyLimitMiddleware` 在解析前执行 | 已实现 |
| `CMS_MULTIPART_OVERHEAD_BYTES` | `1048576` | multipart 头部/边界预留（1 MiB），与应用上传上限相加得到 11 MiB 请求体上限 | 已实现 |
| `CMS_MEDIA_ROOT` | `media` | 本地媒体目录；生产应使用绝对路径（如 `/srv/cms/media`）并授予运行用户读写权限 | 已实现 |
| `CMS_MEDIA_BASE_URL` | `http://localhost/media` | 媒体公开 URL 前缀；生产必须为 `https://`，否则拒绝启动 | 已实现 |
| `CMS_PREVIEW_BASE_URL` | `http://localhost/preview` | 预览链接前缀；生产必须为 `https://`，否则拒绝启动 | 已实现 |
| `CMS_RELEASE_ROOT` | `releases` | 发布产物根目录；生产使用绝对路径（如 `/srv/cms/releases`），Worker 与 Nginx 读取同一路径 | 已实现 |
| `CMS_RELEASE_LEASE_SECONDS` | `240` | Worker 租约时长，至少为 120 s 构建 SLA 的两倍 | 已实现 |
| `CMS_PREVIEW_RATE_LIMIT` | `60` | 单 IP 预览访问上限（进程内滑动窗口） | 已实现 |
| `CMS_PREVIEW_RATE_WINDOW_SECONDS` | `60` | 预览限流窗口（秒） | 已实现 |
| `CMS_PUBLIC_RATE_LIMIT` | `120` | 单 IP 公开读取上限（进程内滑动窗口） | 已实现 |
| `CMS_PUBLIC_RATE_WINDOW_SECONDS` | `60` | 公开读取限流窗口（秒） | 已实现 |
| `CMS_PUBLIC_CACHE_TTL_SECONDS` | `5` | 公开读取进程内缓存 TTL（秒） | 已实现 |
| `CMS_TRUST_PROXY_HEADERS` | `false` | 开启后公开读取/预览限流取 `X-Forwarded-For` 最左值；只应在 API 仅经可信代理可达时开启（见 4.6） | 已实现，但登录/审计未使用该开关 |
| `CMS_LOGIN_RATE_LIMIT` | `5` | 账号级登录失败阈值（与窗口配合，超过后临时封禁） | 已实现 |
| `CMS_LOGIN_RATE_WINDOW_SECONDS` | `60` | 登录限速窗口（秒） | 已实现 |
| `CMS_LOGIN_IP_RATE_LIMIT` | `20` | 单 IP 登录尝试上限（进程内滑动窗口） | 已实现 |
| `CMS_LOGIN_GLOBAL_RATE_LIMIT` | `100` | 站点全局登录尝试上限（进程内滑动窗口） | 已实现 |
| `CMS_ALLOWED_ORIGINS` | `[]` | CORS 白名单，JSON 数组；含 `*` 时拒绝启动 | 已实现 |
| `CMS_LOG_LEVEL` | `INFO` | 传给 `logging.basicConfig`；未做枚举校验 | 已实现 |

### 4.2 生产校验与已知缺口

**已由 `Settings` 强制（`backend/app/config.py`）**：

- `CMS_ENV=prod` 时，`CMS_SECRET_KEY` 必须由环境显式提供；未提供时进程拒绝启动。
- `CMS_SECRET_KEY` 最短 32 字符；空值或过短会被拒绝。
- `CMS_ENV=prod` 时 `CMS_COOKIE_SECURE=true`、`CMS_COOKIE_HTTPONLY=true`，否则拒绝启动。
- `CMS_COOKIE_SAMESITE=none` 且 `CMS_COOKIE_SECURE=false` 时拒绝启动。
- `CMS_ALLOWED_ORIGINS` 含 `*` 时拒绝启动。
- `CMS_ENV=prod` 时 `CMS_MEDIA_BASE_URL` 必须为 `https://`，否则拒绝启动。
- `/docs` 只在非生产环境开放，`/redoc` 始终关闭；`/openapi.json` 在生产仍保留，需由入口限制。
- `CMS_ENV=dev` 启动时打印非生产配置警告。

**尚未由代码强制（B-01 为上线阻断项，其余由部署检查补偿）**：

| 缺口 | 风险 | 补偿措施 |
| --- | --- | --- |
| 生产 `CMS_DATABASE_URL` 仍可指向 `.env.example` 的默认 `cms:cms` | AC-SEC-23 第 4 条要求不得使用默认凭据 | **B-01（上线阻断）**：必须在 `Settings` 增加启动硬校验，命中默认凭据对（user/password 均为 `cms`）时拒绝启动；上线检查表仅作纵深防御。当前 PR 未改代码。 |
| `/openapi.json` 在生产仍可访问 | 暴露接口结构 | Nginx 仅允许内网/CI 访问，或 `deny all` |
| `CMS_LOG_LEVEL` 无枚举校验 | 配错导致启动失败或日志过少 | 部署模板固定 `INFO`，变更走评审 |
| 生产 CORS 来源未强制 HTTPS | 误配 HTTP 来源会削弱 Cookie 保护 | 检查表核对所有来源为 `https://`；M5 前补启动校验 |
| 登录 IP/全局限速使用进程内滑动窗口（账号级使用 `login_throttles` 表） | 单机多 worker 或多实例会分片，实际限速被放大；AC-SEC-16 要求共享 | D-11：M5 安全验收前切共享限流存储；当前单 worker 部署或接受近似限速 |
| 公开读取与预览限流使用进程内滑动窗口，公开读取缓存也是进程内字典 | 多 worker 各自计数、缓存不共享；重启清零；CDN 前可能放大流量 | 见 4.6.3：共享限流与缓存，或网关/CDN 等价边缘限流；验收包含双 worker 测试 |
| `CMS_TRUST_PROXY_HEADERS` 只影响公开读取/预览限流的 IP，登录与审计仍用 `request.client.host`；`_client_ip` 取 XFF 最左值且不校验 peer/IP 格式 | API 若可直连或代理未覆盖 XFF，客户端可伪造 IP 绕过限流；多跳链路取值不可信 | 见 4.6.2/4.6.5：API 只绑定回环/私网、代理覆盖 XFF、Uvicorn 只信任入口代理；多跳前加固解析逻辑 |
| `audit_logs` 没有 `ip`/`user_agent` 列，AC-SEC-17 要求的 IP/User-Agent 未落库 | 安全事件无法按来源追溯；仅靠 request_id 与限流键不能替代审计字段 | 需新增迁移与写入逻辑，M5 安全验收前关闭；验证 SQL 见 9.2.4，本轮不伪造字段证据 |

**B-01 实现要求（AC-SEC-23 第 4 条，本轮未实施）**：

- 在 `Settings` 的 `model_validator(mode="after")` 中增加生产数据库凭据校验：`env == "prod"` 时，若解析后的 user == `cms` 且 password == `cms`（或完整 URL 等于默认值 `cms:cms@127.0.0.1:3306/cms`），抛出 `ValueError`，进程拒绝启动；不要求 host/database 也匹配，避免用 `localhost` 或其他库名绕过；与现有 `CMS_SECRET_KEY`、Cookie 校验保持同样的 fail-closed 行为。
- 校验应基于解析后的 SQLAlchemy URL，而不是字符串前缀匹配，避免大小写、URL 编码或附加参数绕过；只拦截“默认凭据组合”，不要误伤测试库 `cms_test` 或自定义强密码。
- 补 pytest：默认 pair 换 `localhost`/其他库名仍拒绝、仅用户名相同但强密码通过、仅库名相同但不同主机通过、自定义生产 URL 通过、非生产默认 URL 通过；断言异常信息不包含密码。
- 上线检查表保留为第二道防线；M5 验收以“生产默认凭据对启动失败”的实测记录为准。本 PR 仅记录要求，代码实现属于后续 M5 前置任务（B-01）。

### 4.3 Worker 运行变量（部分未实现）

`CMS_RELEASE_ROOT`（默认 `releases`）与 `CMS_RELEASE_LEASE_SECONDS`（默认 `240`）已实现并在 4.1 列出。下表**当前代码不存在**，仅用于 Worker 调度落地时统一配置；实施时必须同步 `config.py`、`.env.example`、`DEVELOPMENT.md`、测试与部署模板。

| 变量 | 建议默认值 | 用途 |
| --- | --- | --- |
| `CMS_CURRENT_POINTER` | `/srv/cms/releases/current` | 线上快照符号链接/指针；与 Worker 默认路径一致。 |
| `CMS_WORKER_ID` | 主机名 + PID | 写入 `job_runs.lease_owner`，便于定位执行者。 |
| `CMS_WORKER_POLL_INTERVAL_SECONDS` | `5` | 无任务时的轮询间隔。 |
| `CMS_WORKER_CONCURRENCY` | `1` | 单 Worker 并行构建数；按 CPU/磁盘压测调整。 |
| `CMS_RELEASE_RETENTION` | `20` | 保留的成功批次数量；当前批次与回滚目标优先。 |
| `CMS_BUILD_TIMEOUT_SECONDS` | 按 500 页 120 s 目标留足余量 | 超时把批次标为失败，避免无限占用租约。 |
| `CMS_OUTBOX_MAX_ATTEMPTS` | `5` | outbox/job 自动重试上限；超限进入死信并告警。 |
| `CMS_OUTBOX_BACKOFF_SECONDS` | `30,120,600,1800,7200` | 退避序列（秒），带抖动；与 3.5 的重试策略一致。 |
| `CMS_ACTIVATION_PENDING_SLA_SECONDS` | `300` | `activation_state='pending'` 超过该时长告警并升级人工。 |

公开读取、预览访问以及上传/发布/预览创建限流已使用 `shared_rate_limits` 数据库实现，5 秒公开缓存使用 `shared_public_cache`；多 API worker 共享同一窗口和 active release 键空间。生产仍建议在边缘增加等价限流与 CDN 缓存；只有 API 位于可信反向代理之后时才设置 `CMS_TRUST_PROXY_HEADERS=true`，由代理覆盖客户端伪造的 `X-Forwarded-For`。

公开读取审计默认按 `CMS_PUBLIC_AUDIT_SAMPLE_PERCENT=10` 确定性采样；缓存数据库故障
fail-open 回退 release 读取，限流存储故障 fail-closed 返回 503。

### 4.4 密钥管理

1. **来源**：生产密钥放在 systemd `EnvironmentFile`（`/etc/cms/cms.env`，`root:cms 0640`）、容器 secret 或云密钥管理服务；不要写进镜像、仓库、CI 日志或发布产物。
2. **CI**：GitHub Actions 使用 Environment secrets 或 OIDC 换取短期凭据（D-09）；PR 工作流不接触部署密钥，fork PR 不得获得 secrets。
3. **数据库账户**：建议分离 `cms_app`（业务 DML + 审计 INSERT/SELECT）、`cms_migrate`（DDL/迁移）、`cms_backup`（备份读取）、`cms_audit_cleanup`（仅按保留窗口删除审计）四个账户，最小权限；应用账户不持有 `GRANT`/`DROP` 权限。
4. **轮换**：`CMS_SECRET_KEY` 当前是单密钥（D-12），轮换会使现有会话与预览令牌立即失效，需要维护窗口并提前通知；数据库密码轮换与部署流水线联动，避免应用重启后连不上。
5. **仓库卫生**：`.gitignore` 已忽略 `.env`、`.env.*`（保留 `.env.example`）、`*.pem`、`*.key`；Gitleaks 全历史扫描已由 PR #7 落地为 `ci-gate` required 项，发现泄漏立即轮换并审计。
6. **日志与错误**：统一错误处理只输出白名单 `details`；日志不得记录密码、会话/CSRF/预览令牌、完整请求体或富文本正文。

**审计只追加的授权模型（B-04）**：仓库提供 `scripts/audit_grants.sql`，由 DBA 按环境执行并留存 `SHOW GRANTS` 证据。

- `audit_logs` 对 `cms_app` 只授予 `SELECT`、`INSERT`；业务表逐表授予 DML（`audit_logs`、`alembic_version` 除外），应用代码不得提供修改/删除审计的入口。**不要先授予 `cms.*` 的 UPDATE/DELETE 再对 `audit_logs` 执行 REVOKE：MySQL 不支持表级负授权。** 逐表授权生成方式见 9.2.4。
- 保留清理使用独立 `cms_audit_cleanup`，只允许按窗口删除（例如受控存储过程 `DELETE FROM audit_logs WHERE occurred_at < UTC_TIMESTAMP() - INTERVAL 180 DAY`），不允许 `UPDATE`，也不授予业务表权限。
- `cms_migrate`/DBA 仅在迁移或破窗时使用 DDL，破窗操作必须有变更记录并写入审计。
- 验证证据：以 `cms_app` 执行 `UPDATE/DELETE audit_logs` 必须报权限错误；`SHOW GRANTS` 审查留档；清理任务在隔离库验证只删除过期行；备份中审计日志不可被应用账号覆盖。审计“不可篡改”由数据库权限 + 只追加测试 + 离机备份共同证明，不能只在文档中声明。

```sql
-- 示例，库名/主机按实际环境替换；业务表逐表授权见 9.2.4
GRANT SELECT, INSERT ON cms.audit_logs TO 'cms_app'@'10.%';
GRANT SELECT, DELETE ON cms.audit_logs TO 'cms_audit_cleanup'@'10.%';
GRANT EXECUTE ON PROCEDURE cms.prune_audit_logs TO 'cms_audit_cleanup'@'10.%';
```

### 4.5 生产安全默认值

上线配置至少满足：

```text
CMS_ENV=prod
CMS_SECRET_KEY=<至少 32 字符的随机值，由密钥管理注入>
CMS_DATABASE_URL=mysql+pymysql://cms_app:<强密码>@<私网地址>:3306/cms?charset=utf8mb4
CMS_COOKIE_SECURE=true
CMS_COOKIE_HTTPONLY=true
CMS_COOKIE_SAMESITE=lax
CMS_ALLOWED_ORIGINS=["https://admin.example.com"]
CMS_SITE_ID=<稳定站点 UUID>
CMS_MEDIA_ROOT=/srv/cms/media
CMS_MEDIA_BASE_URL=https://media.example.com
CMS_PREVIEW_BASE_URL=https://www.example.com/preview
CMS_RELEASE_ROOT=/srv/cms/releases
# 只有 API 仅经可信入口代理可达时才开启；详见 4.6
CMS_TRUST_PROXY_HEADERS=true
CMS_LOG_LEVEL=INFO
```

- `CMS_ALLOWED_ORIGINS` 只在管理端与 API 不同源时配置；同源部署可留空。绝不允许 `*`。
- `CMS_SESSION_TTL_SECONDS=28800` 与 `CMS_PREVIEW_TOKEN_TTL_SECONDS=1800` 是默认值；如需调整，同步安全评审。
- `CMS_UPLOAD_MAX_BYTES` 保持 10 MiB，应用 multipart 请求体上限为 11 MiB（上传上限 + overhead）；Nginx `client_max_body_size` 设为 12m，让应用先返回统一 413；超过 Nginx 上限的请求由 `error_page 413` 返回同样的 JSON 结构（见 6.3）。
- 生产环境由 Nginx/LB 强制 HTTPS；应用本身不监听公网。
- `CMS_TRUST_PROXY_HEADERS=true` 不能单独作为安全措施：必须同时满足 4.6.2 的绑定地址、代理覆盖 XFF、Uvicorn 信任列表与多跳限制。

### 4.6 可信反向代理、客户端 IP 与共享限流/缓存

#### 4.6.1 当前实现

- `CMS_TRUST_PROXY_HEADERS`（`backend/app/config.py` 的 `trust_proxy_headers`，默认 `false`）目前只被 `backend/app/api/public.py::_client_ip` 使用：开启后取 `X-Forwarded-For` 的**第一个**值作为公开读取与预览限流的客户端 IP；关闭时使用 `request.client.host`。
- 登录限流与审计仍直接使用 `request.client.host`（`backend/app/api/auth.py`）。该值是否等于真实客户端 IP 取决于 Uvicorn 的 `--proxy-headers`/`--forwarded-allow-ips`；未正确配置时，所有经 Nginx 的请求会共享 `127.0.0.1` 桶，单 IP 限速失效、全局桶被快速耗尽。
- 登录/预览/公开读取的滑动窗口与公开读取 5 秒缓存均在进程内（`_ip_attempts`、`_global_attempts`、`_preview_attempts`、`_public_attempts`、`_public_cache`）；`uvicorn --workers 2` 或多实例会分片，重启即清空。
- `_client_ip` 不校验 immediate peer、不校验 XFF 值是否为 IP、也不处理多跳链；因此只有在“API 不可被绕过、代理会覆盖 XFF”时才允许开启。

#### 4.6.2 生产代理链要求

1. API 只绑定 `127.0.0.1` 或私网；安全组/防火墙只允许入口 Nginx/LB 访问应用端口，禁止公网直连。
2. 入口代理必须覆盖客户端传入的转发头，而不是追加：

   ```nginx
   proxy_set_header X-Forwarded-For $remote_addr;
   proxy_set_header X-Forwarded-Proto $scheme;
   proxy_set_header Host $host;
   ```

   禁止 `$proxy_add_x_forwarded_for`，否则客户端可自带 `X-Forwarded-For: <伪造 IP>`，应用取第一个值时会采信伪造值。
3. 若前面还有 CDN/LB，先在最外层用 `ngx_http_realip_module` 还原真实客户端，且只信任明确网段：

   ```nginx
   set_real_ip_from 203.0.113.0/24;  # 示例网段，替换为 CDN/LB 出口网段
   real_ip_header X-Forwarded-For;
   real_ip_recursive on;
   ```

   `set_real_ip_from` 不得出现 `0.0.0.0/0`/`::/0`；网段变更走变更评审。还原后再由本机 Nginx 用 `$remote_addr` 覆盖给应用。
4. Uvicorn 只信任入口代理：

   ```bash
   uvicorn app.main:app --app-dir backend --host 127.0.0.1 --port 8000 --workers 2 \
     --proxy-headers --forwarded-allow-ips=127.0.0.1
   ```

   `--forwarded-allow-ips` 只填入口代理地址/CIDR，禁止 `*`。若 API 端口可能被绕过，必须关闭 proxy headers，否则 `request.client.host` 可被伪造。Uvicorn 信任转发头后，`request.client.host` 与 `request.base_url` 会使用 `X-Forwarded-For`/`X-Forwarded-Proto`，登录 Origin 校验与审计 IP 才正确。
5. `CMS_TRUST_PROXY_HEADERS=true` 只在第 1–4 条同时满足时设置；该开关不是“所有转发头都可信”的通用开关，只影响公开读取/预览限流的 IP 取值。
6. 多跳链路（CDN → LB → Nginx）建议在应用侧按“从右向左跳过可信 CIDR、取第一个不可信地址”解析，并限制转发链长度与 IP 格式；当前实现取最左值且不验 peer，多跳场景不得直接启用，需先加固解析逻辑并补测试。

#### 4.6.3 共享限流与缓存要求

生产只要运行多个 API 进程/实例，就必须把以下状态移出进程内存：

| 状态 | 当前实现 | 生产要求 |
| --- | --- | --- |
| 登录单 IP/全局限流 | `backend/app/security/service.py` 进程内 deque | 共享存储；键含 `site_id + scope + client_ip`，窗口与阈值沿用 `CMS_LOGIN_*` |
| 公开读取限流 | `backend/app/api/public.py` 进程内 deque | 共享存储；键含 `site_id + public_read + client_ip` |
| 预览限流 | 同上 | 共享存储；不能只按预览路径计数，否则可绕过 IP 限制 |
| 公开读取 5 秒缓存 | 进程内 dict，键含 active release token | 共享缓存，或每进程缓存但必须以 release token 隔离；TTL 不超过 `CMS_PUBLIC_CACHE_TTL_SECONDS` |

选型二选一，必须在 M5 安全验收前确定并落地：

- **Redis**：私网或 Unix socket，启用 ACL/密码与 TLS（跨主机时）；键前缀如 `cms:rl:<site_id>:<scope>:<hash(client_ip)>`，TTL = 窗口 + 5 秒；用 Lua 或 `INCR`+`EXPIRE` 保证原子性；`maxmemory-policy` 使用 `noeviction` 或仅淘汰带 TTL 的键并监控内存；限流数据可不持久化，但重启会短暂放宽限制，需在验收中说明。Redis 只用于限流/短缓存，不作为异步队列（D-06）。
- **MySQL**：新增限流计数表（如 `rate_limit_counters`，需迁移，当前不存在），主键 `(site_id, scope, bucket_key, window_start)`，用 `INSERT ... ON DUPLICATE KEY UPDATE` 原子累加；窗口结束行由清理任务删除，索引需支持按 `window_start` 清理；热点 IP 的并发写入要压测，避免拖慢登录/公开读取。MySQL 方案不引入新基础设施，但会把限流写放大到主库。

共同要求：

- 键中不得包含邮箱、密码、会话/预览令牌等敏感值；IP 可哈希后存储，但审计需要原始 IP 时按隐私策略单独保留。
- 计数器必须有 TTL/清理；失败不得静默改成“无限放行”。登录端点依赖数据库，共享存储不可用时按 fail-closed 返回 429/503；公开读取可在共享存储故障时 fail-open 限流但必须告警，并在恢复后补记。
- 公开缓存键必须包含当前 active release token（`active_release_token`），发布激活后自然失效；预览、管理端、带 Cookie 的响应不得进入共享缓存。
- 监控 429 比例、共享存储错误率/延迟、键数量、清理积压与缓存命中率；故障告警接入 5.4。

#### 4.6.4 生产配置示例

```text
# 仅当 API 只经可信入口代理可达时开启
CMS_TRUST_PROXY_HEADERS=true

# 以下名称是共享限流落地时的建议配置，当前代码不存在，需与实现一起评审：
# CMS_RATE_LIMIT_BACKEND=redis        # redis | mysql
# CMS_REDIS_URL=rediss://cms-rl:<password>@redis.internal:6379/0
# CMS_RATE_LIMIT_KEY_PREFIX=cms:rl:
```

#### 4.6.5 验收

1. 两个 API worker（`--workers 2`）下，从同一 IP 连续请求公开端点，超过 `CMS_PUBLIC_RATE_LIMIT` 后返回 429，且两个 worker 合计计数不被放大。
2. 重启一个 worker 后，计数仍保留（共享存储生效），不出现“重启即清零”。
3. 直接访问应用端口并伪造 `X-Forwarded-For: 198.51.100.7`：真实 peer 非可信代理时不得采信该头；经入口代理时，代理覆盖后的值才是限流键。
4. 发布新批次后，公开读取缓存不再返回上一 release 的内容（token 变化），且 5 秒内完成收敛。
5. 共享存储故障演练：登录 fail-closed、公开读取按既定策略处理并触发告警；恢复后计数与缓存不产生脏数据。

## 5. 可观测性

### 5.1 健康检查

**已实现**：`GET /healthz` 返回 `{status:"ok", service, version}`，不访问数据库（`backend/app/api/health.py`），适合作存活探针。可用于：

- Nginx upstream 健康检查、systemd/容器重启判断；
- 外部黑盒监控从公网访问管理端域名，确认 TLS、静态文件与 API 反向代理链路；
- 发布后 smoke：`/healthz` 200 且 `service`/`version` 符合预期。

**尚未实现**：

- 就绪探针 `/readyz`：建议检查数据库 `SELECT 1` 与 Alembic 当前版本，用于滚动发布时判断实例是否可接流量；不得把数据库检查塞进 `/healthz`，否则会破坏 AC-025“健康探针不依赖数据库”的验收。
- 指标端点 `/metrics`：建议仅在私网暴露，不经过公网 Nginx。
- Worker 健康：没有 HTTP 端点；用日志、指标（最近心跳/最后成功时间）与 `job_runs` 积压判断。

> 新增 `/readyz`、`/metrics` 属于新的运行时 path，必须先更新 `contracts/openapi.yaml`、锁文件与追踪链，否则 `scripts/check_contract.py` 会拒绝。

**外部检查建议**：

- 公开站点首页、`/sitemap.xml`、`/robots.txt` 的 HTTP 状态与关键内容；
- 管理端 `index.html` 可访问且返回 `no-store`；
- TLS 证书有效期与链完整性；
- 数据库连接数与慢查询（只读监控账户）。

### 5.2 日志

**现状**：`main.py` 使用 `logging.basicConfig(level=...)`；`RequestIDMiddleware` 为每个请求生成/沿用 `X-Request-ID` 并写入响应头；未处理异常记录 `request_id` 与路径。尚未接入结构化日志、访问日志字段或集中采集。

**建议字段**：

| 字段 | 说明 |
| --- | --- |
| `timestamp` / `level` / `service` / `env` / `version` | 基础定位信息。 |
| `request_id` | 与响应头 `X-Request-ID`、审计记录一致；Nginx 可生成并透传。 |
| `method` / `path` / `status` / `duration_ms` | HTTP 访问日志；路径避免记录敏感查询。 |
| `user_id` / `role` / `site_id` | 认证后记录；未认证请求不伪造。 |
| `release_id` / `job_run_id` / `attempt` / `lease_generation` | Worker 日志用于串联发布过程。 |
| `client_ip` / `user_agent` | 安全审计需要；按隐私策略保留。**当前 `AuditLog` 模型没有这两列，AC-SEC-17 未关闭**，需后续迁移与应用代码补齐（见 9.2.4）。 |

**要求**：

- 不记录密码、密码哈希、会话令牌、CSRF 令牌、预览令牌、完整上传内容与完整请求体。
- 审计日志覆盖登录成功/失败、权限拒绝、内容状态迁移、发布/下线/回滚、媒体删除，保留 180 天（spec 9.5 / AC-SEC-17/18）。
- Nginx access log 记录 `$request_id`、状态码、上游耗时；应用日志与 Nginx 日志通过 `request_id` 关联。
- 日志轮转与保留由 logrotate 或采集器负责；磁盘告警见 5.4。
- Worker 失败日志记录脱敏摘要与产物哈希，不输出数据库连接串或完整堆栈到用户可见响应。

### 5.3 指标

当前没有指标采集。M5 建议至少覆盖以下指标（命名可随选型调整）：

| 类别 | 指标 | 用途 |
| --- | --- | --- |
| HTTP | 请求数、5xx 比例、按路由的 p50/p95/p99 延迟 | 对照 spec 12 的性能目标。 |
| 数据库 | 连接数/使用率、慢查询数、死锁/回滚数 | 发现连接池耗尽与锁冲突。 |
| 发布 | `releases` 按状态计数、排队时长、构建时长、失败次数、重试/死信次数、`activation_state=pending/unknown` 持续时长 | 判断发布链路健康度与激活修复 SLA。 |
| Worker | 租约过期次数、最后心跳时间、`job_runs` 积压、outbox attempt 分布、`activation_state=unknown` 数量 | 发现 Worker 停止、无限重试或租约异常。 |
| 存储 | 发布目录/媒体目录磁盘使用率、inode 使用率、对象存储错误率 | 防止构建因磁盘满失败。 |
| 备份 | 最近成功时间、耗时、恢复演练结果 | 验证 RPO/RTO。 |
| 入口 | Nginx 5xx、上游超时、TLS 证书剩余天数、CDN 命中率/回源错误、CDN 刷新耗时 | 发现入口与 CDN 问题。 |
| 安全 | 401/403/429 比例、CSRF 失败、登录失败次数 | 识别暴力破解与配置错误。 |

### 5.4 告警建议

| 告警 | 建议条件 | 级别 |
| --- | --- | --- |
| API 不可用 | `/healthz` 连续 3 次失败或外部探针 2 分钟失败 | P1 |
| 5xx 升高 | 5 分钟内 5xx 比例 > 1% | P1 |
| 延迟超目标 | 公开端 p95 > 100 ms 或管理端 p95 > 300 ms 持续 10 分钟（按流量校准） | P2 |
| 发布失败 | 任一 `release` 进入 `failed` | P1 |
| 发布积压 | `queued` 超过 10 分钟、outbox `pending` 持续增长或 attempt 接近上限 | P2 |
| 激活未收敛 | `activation_state=pending` > 60 秒告警、> 5 分钟升级；`unknown` 5 分钟未修复 | P1 |
| Worker 异常 | 无心跳 > 2 分钟、租约过期次数突增、`activation_state=unknown` 未收敛 | P1 |
| 磁盘不足 | 发布/媒体/数据库分区 > 80% 或 inode > 80% | P1 |
| 数据库连接 | 连接池使用率 > 80% 持续 5 分钟 | P2 |
| 备份失败 | 最近成功备份超过 26 小时或备份任务报错 | P1 |
| 证书到期 | 剩余有效期 < 14 天 | P1 |
| 安全异常 | 401/403/429 比例突增、CSRF 失败异常 | P2 |
| CDN 刷新失败 | 发布后刷新任务失败、超过 5 分钟未重试成功，或回源 5xx 升高 | P1 |

阈值是初始建议，必须在 M5 压测与灰度期间校准；告警必须能定位到具体 release_id/request_id，避免只报“服务异常”。

## 6. 安全

### 6.1 TLS 与网络边界

- 公网只开放 `80/443`；`80` 永久重定向到 `443`；SSH 限制来源并使用密钥登录。
- TLS 1.2/1.3，禁用弱套件；证书用 ACME/托管证书自动续期；到期告警见 5.4。
- HSTS 在所有子域确认 HTTPS 后启用，`max-age=31536000; includeSubDomains`；是否 `preload` 需单独评审（提交后难以撤回）。
- API 只监听 `127.0.0.1` 或私网；MySQL 不对公网开放；管理端与 Worker 的出站访问按最小权限限制。
- 单机部署时数据库与发布目录在同一主机，仍要通过 Unix 用户权限隔离：Nginx 只读静态目录，API/Worker 以独立低权限用户运行。

### 6.2 安全响应头与 CSP（AC-SEC-19）

按 AC-SEC-19，管理端、公开站点与 API 响应统一注入；静态站点由 Nginx 配置，应用响应由 Nginx 统一补齐。仓库内提供了可直接引用的模板：

- `deploy/nginx/security-headers.conf`：公开站点的安全头 include 片段，包含 CSP、HSTS、`X-Content-Type-Options`、`Referrer-Policy`、`Permissions-Policy`。管理端不能复用该片段，见下一条。
- `deploy/nginx/public-api-headers.conf`：公开只读 API `/public/v1/` 专用片段；在 `proxy_hide_header` 隐藏上游同名头后注入完整安全头，`Referrer-Policy` 固定为 `no-referrer`，不得用于静态页面或预览。
- `deploy/nginx/preview-headers.conf`：预览路由专用片段，只补 API 未下发的 HSTS、Permissions-Policy 与 `X-Robots-Tag`，不重复 CSP/Referrer-Policy/nosniff。
- `deploy/nginx/site.conf.example`：公开站点、`/public/v1/` 与 `/preview/` 反代、独立媒体域的 server/location 示例，演示在每个自行声明 `add_header` 的 location 重复 include，避免继承丢失；公开站点 root 使用规范路径 `/srv/cms/releases/current`。
- `deploy/nginx/admin-security-headers.conf`：管理端专用安全头片段，CSP 与 `web/admin/src/security-headers.ts` 构建期 meta 逐字一致：`img-src 'self' https://media.example.com data: blob:`（媒体域与 `CMS_MEDIA_BASE_URL` 的 origin 对齐，部署时替换；可用 `CMS_ADMIN_MEDIA_ORIGIN` 覆盖，只取 origin）；`data:`/`blob:` 仅用于本地预览，`payment=()`、`X-Frame-Options: DENY`；不得与公开站点片段混用。
- `deploy/nginx/admin.conf.example`：管理端独立域名的 server/location 示例，包含 TLS 占位、HSTS、管理端 CSP、`/api/v1/` 反代、HTML `no-store`、哈希资源长缓存、`/docs`/`/redoc`/`/openapi.json` 拒绝与 `/preview/` 显式 404。

管理端 CSP 与公开站点不同，唯一来源是 `web/admin/src/security-headers.ts::ADMIN_CONTENT_SECURITY_POLICY` 加显式媒体域契约：管理端媒体库在浏览器内用 `data:`/`blob:` 预览本地文件、对象 URL 与待上传缩略图（仅本地预览用途），已发布的缩略图/封面来自 `settings.media_base_url`（默认 `https://media.example.com`），因此 `img-src` 必须同时包含这两个本地来源与显式媒体 origin；管理端不发起支付，`Permissions-Policy` 显式 `payment=()`；同时输出 `X-Frame-Options: DENY`，兼容不支持 CSP `frame-ancestors` 的旧浏览器。这个放宽只发生在管理端独立域名，公开站点仍使用不含 `data:`/`blob:` 的标准片段；不得把管理端策略复制到公开站点，也不得把管理端 `img-src` 放宽成 `https:`、`*` 或媒体域通配。

构建期 meta CSP 与响应头 CSP 由浏览器取交集，因此共享契约是两份策略逐字一致：`img-src` 都必须是 `'self' <媒体域> data: blob:`，媒体域来自 `CMS_ADMIN_MEDIA_ORIGIN`（默认 `https://media.example.com`，只取 origin）。`scripts/check_nginx_templates.sh --static` 用 python3 解析 `web/admin/src/security-headers.ts` 的 `DEFAULT_ADMIN_MEDIA_ORIGIN` 与 `buildAdminContentSecurityPolicy` 返回数组（兼容旧版数组），再与 Nginx 响应头逐字比对；meta 缺少媒体域或解析结构未知都会显式失败，不会静默跳过。因此合并顺序必须是前端 CSP PR #47 → 本 PR #44；媒体域必须与 `CMS_MEDIA_BASE_URL` 的 origin 相同（去掉 `/media` 路径）；只改 Nginx 或只改 meta 都不足以放行已发布缩略图，也不能用 `https:` 通配绕过。

```nginx
# 与 deploy/nginx/security-headers.conf 保持一致；media.example.com 按实际域名替换
add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;
add_header X-Content-Type-Options "nosniff" always;
add_header Referrer-Policy "strict-origin-when-cross-origin" always;
add_header Permissions-Policy "camera=(), microphone=(), geolocation=()" always;
add_header Content-Security-Policy "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' https://media.example.com; font-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'" always;
```

`security-headers.conf` 与 `public-api-headers.conf` 各自维护一份 CSP，强制行与 Report-Only 行都必须逐字一致；修改任一处后执行下面的断言（两条 `diff` 均无输出）：

```bash
diff <(grep '^add_header Content-Security-Policy "' deploy/nginx/security-headers.conf) \
     <(grep '^add_header Content-Security-Policy "' deploy/nginx/public-api-headers.conf)
diff <(grep '^# add_header Content-Security-Policy-Report-Only "' deploy/nginx/security-headers.conf) \
     <(grep '^# add_header Content-Security-Policy-Report-Only "' deploy/nginx/public-api-headers.conf)
```

`scripts/check_nginx_templates.sh --static` 会一次执行上述断言及关键头、预览/public API 分层检查；该脚本不在 CI 中运行，用法见 9.3。

要点：

- `script-src` 不包含 `unsafe-inline`（首版禁止自定义 HTML/JS）；Vite 生产构建的脚本均为外部文件。JSON-LD 以 `<script type="application/ld+json">` 数据块输出，不执行脚本；Report-Only 阶段若浏览器将其判为违规，应使用 hash/nonce 例外，不得因此放开 `unsafe-inline`。
- `style-src` 的 `unsafe-inline` 仅用于兼容组件内联样式；若构建产物可去除内联样式，应收紧为 `'self'`。
- `img-src` 只允许当前站点与媒体域。**内容图片白名单口径**：当前实现 `web/packages/blocks/src/safe-url.ts::safeImageSrc` 允许站内路径与任意 `https://` 图片；本模板按目标态只允许 `'self'` 与 `https://media.example.com`。两者尚未完全对齐（跨轨跟踪项：spec 9.3 / `safeImageSrc` / 本文 6.2）：
  - 不得为了兼容任意外链图片而把 CSP 放宽成 `https:`、`*` 或临时域名通配；
  - Report-Only 阶段会暴露被 CSP 拦截的外域图片；应先把 `safeImageSrc` 收紧到显式媒体域（或业务确认的域名清单），再切强制 CSP；
  - 若业务必须允许外部图片，代码白名单与 CSP 必须使用同一份显式域名清单并同步评审，不能只改其中一侧。
- `connect-src` 按最终 API 域名生成：本方案公开站点与 `/public/v1/*` 同域、管理端与 `/api/v1/*` 同域，因此 `'self'` 成立；若 API 迁到独立 `api.example.com`，必须把该域加入 `connect-src` 并同步 CORS。若设置 `CMS_PUBLIC_API_BASE_URL` 指向独立 API 域，构建产物会从该域取数，CSP 必须同步放行。
- `frame-ancestors 'none'` 防止点击劫持；`base-uri`、`form-action`、`object-src` 收紧默认行为。
- CSP 强制上线流程：① 先注释强制 CSP、启用 `Content-Security-Policy-Report-Only`（`security-headers.conf` 与 `public-api-headers.conf` 必须同步切换），用 9.2.1 确认只返回 report-only；② 观察 24–72 小时，修正 `safeImageSrc` 外链、JSON-LD 或第三方资源违规；③ 无阻断后切强制 CSP，保留报告端点一个短窗口；④ 归档报告样例与 `curl -sI` 输出。报告端点不要记录 Cookie、查询串或表单内容。
- 管理端与公开站点都必须配置；CDN 回源与边缘响应头需一致，避免 CDN 覆盖或剥离安全头。
- **预览响应头分层**：`CMS_PREVIEW_BASE_URL=https://www.example.com/preview` 时，Nginx 必须提供 `location /preview/` 反代；否则预览链接会落入静态根并 404。预览 HTML 由 API 自带严格 CSP（`default-src 'none'`）、`Cache-Control: no-store`、`Referrer-Policy: no-referrer`、`X-Content-Type-Options: nosniff`，因此该 location 只 include `preview-headers.conf`，不得再 include 标准安全头片段或添加第二个 CSP；否则会出现重复 CSP 或覆盖更严格的预览策略。`/public/v1/` 同样先 `proxy_hide_header` 掉 API 已设置的 `X-Content-Type-Options`/`Referrer-Policy`，但必须 include `public-api-headers.conf`（`Referrer-Policy: no-referrer`），不能 include 标准片段；否则 `strict-origin-when-cross-origin` 会把 API 的 `no-referrer` 放宽，并叠加出两份同名头。
- **Nginx `add_header` 继承陷阱**：任一 `location` 内再次使用 `add_header` 后，server 级响应头不会自动继承，`/media/`、`/assets/`、`/preview/` 等 location 可能丢失 HSTS/CSP/Referrer-Policy。`site.conf.example` 在每个相关 location 重复 include；上线时用 9.2.1 的 `curl -sI` 命令对 `/`、`/assets/<file>`、媒体域、`/public/v1/site`、`/preview/<resource_type>/<id>` 逐项验证。
- HSTS 只在 HTTPS server 下发，`includeSubDomains` 要求所有子域已启用 HTTPS；`preload` 需单独评审（提交后难以撤回）。
- 安全头的部署后验证命令与期望值见 9.2.1（AC-SEC-19）；本地容器校验记录见 9.3，本轮不伪造生产响应头证据。

### 6.3 管理面、媒体与缓存

- **管理面收敛**：生产 `/docs`、`/redoc` 已关闭；`/openapi.json` 仍需在边缘拒绝公网访问（6.2）。管理端建议独立域名 + VPN/IP 白名单；管理端 `index.html` 返回 `no-store`，带哈希的资源可长缓存。`deploy/nginx/admin.conf.example` 已给出 `/api/v1/` 反代、SPA 回退、`/docs`/`/redoc`/`/openapi.json` 404 与 `/preview/` 404 的完整示例；管理端安全头必须使用 `admin-security-headers.conf`，不能复用公开站点片段。
- **管理 API 缓存**：spec 10.1 要求管理端响应 `Cache-Control: no-store`；当前 main 尚未实现该响应头，M5 上线前必须补齐并纳入检查。
- **媒体交付（AC-SEC-14）**：只允许 JPEG/PNG/WebP/GIF/PDF；响应带 `X-Content-Type-Options: nosniff`；PDF 使用 `Content-Disposition: attachment`；禁止 SVG/HTML；存储键随机，原始文件名仅展示。生产优先使用独立媒体域名（`CMS_MEDIA_BASE_URL=https://media.example.com`），不与管理端同域执行脚本；`deploy/nginx/site.conf.example` 给出独立 media server 与 PDF 下载 location。若暂时同域，至少使用独立 `/media/` 路径并保留同样的响应头；媒体域未定（D-04）时按此模板部署。
- **媒体 MIME / PDF 处置（M1 已实现扩展名，部署侧配置）**：M1 媒体服务按 magic number 检测并生成受控扩展名（`.jpg/.png/.webp/.gif/.pdf`）；Nginx `types` 按扩展名返回 Content-Type，`default_type application/octet-stream`；`location ~* \.pdf$` 追加 `Content-Disposition: attachment`，图片内联。若改为无扩展名 key，媒体必须由应用/独立媒体服务按数据库 MIME 返回，不能依赖 Nginx 猜测。部署 smoke 覆盖：图片浏览器渲染、PDF 触发下载、未知扩展名返回 `application/octet-stream`。
- **上传限制与 413**：应用 `CMS_UPLOAD_MAX_BYTES=10 MiB`，multipart 请求体上限 11 MiB（含 1 MiB overhead），由 `RequestBodyLimitMiddleware` 在解析前执行；Nginx `client_max_body_size 12m`，略高于应用上限，让请求先进入应用并返回统一 `PAYLOAD_TOO_LARGE` JSON。超过 12 MiB 的请求由 Nginx `error_page 413` 返回同样结构（`code=PAYLOAD_TOO_LARGE`、`request_id=$request_id`），不得返回 Nginx 默认 HTML。smoke 覆盖：≤10 MiB 文件成功、文件超 10 MiB 应用 413、multipart 请求体超 11 MiB 应用 413、>12 MiB Nginx 413，格式一致。应用侧已按 magic number 与尺寸校验（M1，PR #8）。
- **Cookie / CORS / CSRF**：生产 Cookie `Secure + HttpOnly + SameSite=Lax`；CORS 只允许显式来源且禁止 `*`；管理端写请求必须携带 `X-CSRF-Token`（M1 实现）。
- **预览**：预览令牌 HMAC 签名、短 TTL、`noindex`、不进 sitemap（M3）；`CMS_PREVIEW_BASE_URL` 指向的 `/preview/` 必须由 `deploy/nginx/site.conf.example` 的 `location /preview/` 反代到 API，不能落到静态根；预览响应由 API 下发 CSP/no-store/no-referrer/nosniff，Nginx 只补 HSTS/Permissions-Policy/`X-Robots-Tag`（`deploy/nginx/preview-headers.conf`）。预览域名/路径不要被 CDN 缓存，`X-Robots-Tag: noindex, nofollow` 与 API 的 `noindex` 共同防索引。
- **错误响应**：统一错误结构已实现白名单 `details`；500 不返回堆栈、SQL 或内部路径。

### 6.4 备份与恢复演练（MySQL + 产物目录）

目标沿用 spec 第 12 章：RPO ≤ 15 分钟、RTO ≤ 2 小时。备份对象至少包括 MySQL、发布产物目录、媒体目录、配置与密钥、审计日志。以下命令在备份主机执行，路径、主机名与账号按实际环境替换；密码通过 0600 权限的 `--defaults-extra-file` 提供，不出现在命令行与日志。

**备份前置**：

```bash
install -d -m 0700 /backup/cms/{mysql,binlog,releases,media,meta}
cat > /etc/cms/backup.cnf <<'CNF'
[client]
host=127.0.0.1
user=cms_backup
password=<强密码，仅备份账号>
CNF
chmod 0600 /etc/cms/backup.cnf
```

`cms_backup` 只授予 `SELECT`、`RELOAD`、`REPLICATION CLIENT`（或 MySQL 8.4 等价的 `BINLOG MONITOR`）等备份所需权限，不授予业务写入与 DDL。

**每日全量 + binlog**：

```bash
TS=$(date -u +%Y%m%dT%H%M%SZ)
# 1) MySQL 逻辑全量；--source-data=2 记录 binlog 位点，便于 PITR
mysqldump --defaults-extra-file=/etc/cms/backup.cnf \
  --single-transaction --quick --routines --triggers --events \
  --set-gtid-purged=OFF --default-character-set=utf8mb4 --source-data=2 \
  cms > "/backup/cms/mysql/cms-${TS}.sql"
sha256sum "/backup/cms/mysql/cms-${TS}.sql" > "/backup/cms/mysql/cms-${TS}.sql.sha256"

# 2) 记录当前 binlog 位点与 schema 版本；MySQL 8.4 用 SHOW BINARY LOG STATUS，
#    更早版本用 SHOW MASTER STATUS。
mysql --defaults-extra-file=/etc/cms/backup.cnf -e "SHOW BINARY LOG STATUS" \
  > "/backup/cms/meta/binlog-${TS}.txt"
mysql --defaults-extra-file=/etc/cms/backup.cnf -N -B \
  -e "SELECT version_num FROM cms.alembic_version" > "/backup/cms/meta/alembic-${TS}.txt"

# 3) 发布产物与媒体目录；tar 保留符号链接，current 指向原样记录
tar -C /srv/cms -czf "/backup/cms/releases/releases-${TS}.tar.gz" releases
tar -C /srv/cms -czf "/backup/cms/media/media-${TS}.tar.gz" media
sha256sum "/backup/cms/releases/releases-${TS}.tar.gz" \
  "/backup/cms/media/media-${TS}.tar.gz" > "/backup/cms/meta/files-${TS}.sha256"

# 4) 记录 current 指针与本次备份标识
{
  echo "backup_ts=${TS}"
  echo "current_pointer=$(readlink -f /srv/cms/releases/current)"
  echo "release_root=/srv/cms/releases"
} > "/backup/cms/meta/current-${TS}.txt"
```

**binlog 连续归档**：自建 MySQL 用 `mysqlbinlog --read-from-remote-server --raw --stop-never --result-file=/backup/cms/binlog/mysql-bin ...` 由 systemd 常驻；托管 MySQL 使用其 PITR/自动备份能力。归档间隔必须 ≤ 1 分钟并持续传输到离机/异地存储；监控最近成功归档时间与传输失败，归档停滞超过 5 分钟告警。若归档间隔 > 15 分钟，RPO ≤ 15 分钟目标不成立，必须调整目标或改进链路。

**隔离恢复演练步骤（上线前与每季度至少一次）**：

1. 准备隔离主机：空 MySQL 8.x 实例、独立数据库 `cms_restore`、恢复目录 `/srv/cms-restore`、全新测试凭据；禁止连接生产、禁止把生产密钥复制到演练机。
2. 先校验备份完整性：

   ```bash
   sha256sum -c /backup/cms/mysql/cms-<TS>.sql.sha256
   sha256sum -c /backup/cms/meta/files-<TS>.sha256
   ```

   期望：两份校验均为 `OK`；任一失败停止演练。

3. 恢复全量 SQL，记录开始/结束时间：

   ```bash
   mysql -h <restore-db-host> -u cms_restore -p cms_restore < /backup/cms/mysql/cms-<TS>.sql
   ```

4. 按 `meta/binlog-<TS>.txt` 的位点重放 binlog 到目标时间；目标时间使用 UTC，且不得晚于最后一个已归档 binlog：

   ```bash
   mysqlbinlog --stop-datetime="<YYYY-MM-DD HH:MM:SS>" \
     /backup/cms/binlog/mysql-bin.000123 /backup/cms/binlog/mysql-bin.000124 \
     | mysql -h <restore-db-host> -u cms_restore -p cms_restore
   ```

   记录实际重放到的 binlog 文件与位点；期望恢复后的 `alembic_version` 与 `meta/alembic-<TS>.txt` 一致。
5. 恢复产物与媒体目录：

   ```bash
   mkdir -p /srv/cms-restore
   tar -C /srv/cms-restore -xzf /backup/cms/releases/releases-<TS>.tar.gz
   tar -C /srv/cms-restore -xzf /backup/cms/media/media-<TS>.tar.gz
   readlink -f /srv/cms-restore/releases/current
   ```

   期望：输出指向 `/srv/cms-restore/releases/<release_id>/attempt-...`，与备份元数据 `current_pointer` 的 release 部分一致。
6. 用数据库核对当前发布产物哈希。以 `publish_slots.current_release_id` 为准导出期望值：

   ```bash
   mysql -h <restore-db-host> -u cms_restore -p -N -B cms_restore -e "
     SELECT r.artifact_root, CONCAT(LOWER(HEX(a.sha256)), '  ', a.url_path)
     FROM publish_slots s
     JOIN releases r ON r.site_id = s.site_id AND r.id = s.current_release_id
     JOIN release_artifacts a ON a.site_id = r.site_id AND a.release_id = r.id
     WHERE s.site_id = UUID_TO_BIN('<site_uuid>') AND s.slot_key = 'default';
   " > /tmp/current-artifacts.tsv
   artifact_root=$(cut -f1 /tmp/current-artifacts.tsv | head -1)
   cut -f2 /tmp/current-artifacts.tsv > /tmp/expected.sha256
   (cd "/srv/cms-restore/releases/${artifact_root}" && sha256sum -c /tmp/expected.sha256)
   ```

   期望：`sha256sum -c` 全部 `OK`，无 `FAILED`；行数与 `release_artifacts` 中该批次记录数一致。
7. 启动 API（只监听回环、无公网流量），核对 schema 与公开读模型：

   ```bash
   cd /srv/cms
   CMS_ENV=prod \
   CMS_DATABASE_URL="mysql+pymysql://cms_restore:<密码>@<restore-db-host>:3306/cms_restore?charset=utf8mb4" \
   CMS_SECRET_KEY="$(openssl rand -hex 32)" \
   CMS_COOKIE_SECURE=true CMS_COOKIE_HTTPONLY=true CMS_COOKIE_SAMESITE=lax \
   CMS_SITE_ID='<site_uuid>' \
   CMS_MEDIA_ROOT=/srv/cms-restore/media \
   CMS_MEDIA_BASE_URL=https://media.example.com \
   CMS_PREVIEW_BASE_URL=https://www.example.com/preview \
   CMS_RELEASE_ROOT=/srv/cms-restore/releases \
   CMS_TRUST_PROXY_HEADERS=false \
   PYTHONPATH=backend uvicorn app.main:app --host 127.0.0.1 --port 18000 --workers 1 &
   sleep 3
   alembic -c backend/alembic.ini current
   curl -fsS http://127.0.0.1:18000/healthz
   curl -fsS http://127.0.0.1:18000/public/v1/site | head -c 300
   ```

   期望：`alembic current` 与备份记录一致；`/healthz` 返回 200 与 `{"status":"ok",...}`；`/public/v1/site` 返回 200，`release_id` 与当前批次一致。
8. Worker 只做启动与空队列核对（隔离库，不得连生产）：

   ```bash
   cd /srv/cms
   CMS_DATABASE_URL="mysql+pymysql://cms_restore:<密码>@<restore-db-host>:3306/cms_restore?charset=utf8mb4" \
   CMS_RELEASE_ROOT=/srv/cms-restore/releases \
   PYTHONPATH=backend python -m app.cms.publishing.worker
   ```

   期望：无排队任务时输出 `processed=0` 并正常退出；若恢复库含 queued 批次，记录处理数量与产物哈希，不连接生产 Worker。
9. 静态产物 smoke：用 `deploy/nginx/site.conf.example` 生成本地回环配置（`listen 127.0.0.1:18080`，`root /srv/cms-restore/releases/current`，include `deploy/nginx/security-headers.conf`），执行：

   ```bash
   nginx -t -c /tmp/cms-restore-nginx.conf
   curl -sI http://127.0.0.1:18080/ | grep -iE '^(HTTP/|content-security-policy:|x-content-type-options:|referrer-policy:|permissions-policy:)'
   curl -sI http://127.0.0.1:18080/sitemap.xml
   curl -sI http://127.0.0.1:18080/robots.txt
   curl -sI http://127.0.0.1:18080/404.html
   ```

   期望：`/`、`/sitemap.xml`、`/robots.txt` 为 200 或预期的 404 路由行为；响应包含 CSP、`X-Content-Type-Options: nosniff`、`Referrer-Policy`、`Permissions-Policy`。HSTS 只在 HTTPS server 验证，回环 HTTP 测试不产生 HSTS。
10. 记录并归档：本次备份标识、binlog 位点、恢复开始/结束时间、实际 RPO/RTO、失败点与修复项、上述命令输出；未通过不得上线。

**验收点**：

| 项 | 通过条件 |
| --- | --- |
| 备份完整性 | SQL 与产物 tar 的 sha256 校验全部 `OK` |
| MySQL 恢复 | `alembic current` 等于备份元数据记录；关键表行数与备份前抽样一致 |
| PITR | 成功重放到目标 binlog 文件/位点，位点与耗时写入演练记录 |
| 产物一致性 | `release_artifacts` 中当前批次全部 `sha256` 校验通过；无 `FAILED`/缺失文件 |
| 当前指针 | `releases/current` 与 `publish_slots.current_release_id` 指向同一 `artifact_root` |
| API | `/healthz` 200；`/public/v1/site` 200 且 `release_id` 与当前批次一致 |
| 静态站点 | `/`、`/sitemap.xml`、`/robots.txt` 可用；404 行为符合预期 |
| 安全头 | 静态站点响应包含 CSP、`X-Content-Type-Options`、`Referrer-Policy`、`Permissions-Policy`；HTTPS 环境另外验证 HSTS |
| RPO/RTO | 实测 RPO ≤ 15 分钟、RTO ≤ 2 小时；超限必须记录原因与改进项 |
| 隔离性 | 演练机未使用生产凭据、未访问生产网络；证据中不含密钥与令牌 |

**其他要求**：备份加密、异地保存、访问审计；恢复环境使用独立凭据；定期抽样恢复单个表/单个发布目录，避免“备份从未验证”。审计日志的只追加权限与清理任务按 4.4/B-04 验证。P1 安全项在 M5 安全验收前统一关闭并归档。

### 6.5 安全验收时点与已落地门禁

- **P1 关闭时点**：已确认统一为 **M5 安全验收前**（`docs/ci-gates.md` 2.4 明确 P0/P1 在 M5 全部有执行证据并关闭；根 README 里程碑与 `docs/README.md` 的 ci-gates 行已定义 M5 为门禁补齐与安全验收）。本文与 `docs/security-ac.md`、`docs/README.md` 已统一按 M5 口径描述。
- **PR #7 与 M1–M4 已落地**：Gitleaks 全历史密钥扫描、pip-audit 2.9.0 + OSV 依赖审计、Web 门禁（lint/typecheck/test/build/`check:api`，覆盖率与 18 张视觉基线已启用）、MySQL 8.4 迁移往返与 `ci-gate` 汇总。这些是部署前已生效的 CI 门禁。
- **CSP/安全响应头（AC-SEC-19）**：应用层只对 `/public/v1/*` 与 `/preview/*` 注入 `no-store`、`X-Content-Type-Options`、`Referrer-Policy`；完整 CSP/HSTS/Permissions-Policy 仍由部署层下发。Nginx 模板包含 `deploy/nginx/security-headers.conf`、`deploy/nginx/public-api-headers.conf`（`/public/v1/` 固定 `Referrer-Policy: no-referrer`）、`deploy/nginx/preview-headers.conf`、`deploy/nginx/site.conf.example`（含 `/preview/` 反代与头部分层），以及管理端专用 `deploy/nginx/admin-security-headers.conf` 与 `deploy/nginx/admin.conf.example`（管理端 CSP 允许 `data:`/`blob:` 本地预览并显式列入 `https://media.example.com` 媒体域，`payment=()`，见 6.2）。模板只在本地 `nginx:1.28-alpine` 容器中做了 `nginx -t` 与回环 `curl` 校验（见 9.3），尚未在真实部署环境验证；部署后按 9.2 验收，本轮不伪造生产响应头证据。
- **媒体交付（AC-SEC-14）**：媒体由 Nginx 静态域提供，应用只生成 `CMS_MEDIA_BASE_URL` 下的 URL；PDF 下载头、nosniff 与独立媒体域均在 `deploy/nginx/site.conf.example` 落地，部署后按 9.2 验收。
- **审计只追加（AC-SEC-18/B-04）**：授权模型见 4.4 与 9.2.4，账号划分与 SQL 已给出；数据库权限落地与 `SHOW GRANTS` 证据属于部署后验收。
- **依赖扫描**：Gitleaks 与 pip-audit/OSV 已在 `ci-gate` 的 required 集合中；前端依赖审计（npm/pnpm audit）仍按 7.5 扩展点。

## 7. CI/CD

### 7.1 现有 CI

`.github/workflows/ci.yml` 在 PR 与 `push main` 时触发；PR #7（merge `0f10ed4`）已把 PR 级门禁扩展为 6 个并行 job + 1 个汇总 job。`permissions` 为 `contents: read`、`pull-requests: read`，Action 固定到 commit SHA，`concurrency` 对同一 ref 取消进行中的运行。

| Job | 内容 | 说明 |
| --- | --- | --- |
| `quality` | Python 3.11 → `pip install -e ".[dev]"` → ruff lint/format → mypy → pytest（`coverage.json` + JUnit）→ `check_coverage.py` | 后端行/分支覆盖率各 ≥ 80%。 |
| `contract` | 安装依赖 → pytest 生成 JUnit → `check_contract.py` → `check_traceability.py` | 契约覆盖、锁文件逐字节一致、追踪链与 JUnit 对账。 |
| `web` | `working-directory: web`；checkout `fetch-depth: 0`；pnpm 10.29.2 + Node 22.22.1；`pnpm install --frozen-lockfile` → `lint` → `typecheck` → `test` → `test:coverage`/`coverage:changed` → `build` → `test:visual` → `check:api` | 15 分钟超时。覆盖率与 18 张视觉基线已随 M2–M4 启用，脚本缺失时打印 `::notice` 而不是静默跳过。 |
| `mysql-migrations` | MySQL 8.4 service；校验单一 head；`upgrade head → downgrade base → upgrade head → alembic check` | PR #7 落地，迁移往返与 schema 漂移检查已在 PR 级执行。 |
| `secret_scan` | Gitleaks 全历史密钥扫描 | PR #7 落地，失败即阻断。 |
| `dependency_audit` | pip-audit 2.9.0 + OSV | PR #7 落地，发现已知漏洞即阻断。 |
| `ci-gate` | `if: always()`，`needs` 上述全部 job；任一结果不是 `success` 即失败 | PR #7 落地（B-03 已落地）。 |

M1–M4 已合入的 Web 能力（区块协议 v1、页面编辑器、六类区块、公开站点渲染与 18 张视觉基线）由现有 `web` job 覆盖；视觉基线为导航、Hero、富文本、图片、列表、页脚 × 375/768/1440。

`ci.yml` 仍**没有**部署 job、Dockerfile 或镜像构建；M5 新增独立的 `.github/workflows/deploy.yml` 只做手动 dry-run，不接触服务器。B-03 已落地（PR #7），不再列为未实施阻断项。

**公开站点构建口径**：`web` job 执行的 `pnpm build` 会进入 `@cms/site` 的默认 `build`，显式设置 `CMS_SITE_ALLOW_DEMO_SNAPSHOT=true` 并使用演示快照，只证明代码可构建，**不是生产产物**。CI 不产出公开站点发布版本；生产构建必须在部署 workflow 中通过 `build:release` + `CMS_SITE_SNAPSHOT` 完成（见 7.2）。


### 7.2 部署流水线（M5 dry-run）

M5 新增 `.github/workflows/deploy.yml`。它只做公开站点生产构建与产物校验，不连接任何服务器；触发方式为**手动 `workflow_dispatch`**，不在 PR 或 `push main` 时自动运行。

**触发方式与输入**：

| 输入 | 必填 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `deploy_mode` | 是 | `dry-run` | `dry-run` 只构建/校验；`production` 是预留扩展点，需 `CMS_DEPLOY_ENABLED=true` 且仍会在占位步骤失败 |
| `snapshot_source` | 是 | `artifact` | `artifact` 从发布链路的 artifact 下载真实快照；`sample` 仅允许 `dry-run`，使用仓库演示快照验证流水线 |
| `snapshot_run_id` | `artifact` 时是 | 空 | 提供 `cms-site-release-snapshot` artifact 的 workflow run id；必须是本仓库 `main` 上 `completed/success` 的 run，PR/分支 run 会被拒绝 |
| `snapshot_artifact_name` | 否 | `cms-site-release-snapshot` | 发布快照 artifact 名称 |
| `site_base_url` | 否 | `https://www.example.com` | 写入 canonical、sitemap、robots 的公开站点地址，必须是 `https://` |

**快照生产方**：手动运行 `.github/workflows/release-snapshot.yml`，job 仅允许 `refs/heads/main`，可指定 `expected_release_id` 防止 active release 在审批期间变化。workflow 必须在带 `cms-release` label、可访问生产数据库与 `CMS_RELEASE_ROOT` 的私有 runner 上运行，并配置 production Environment 的 `CMS_DATABASE_URL` secret 与 `CMS_RELEASE_ROOT/CMS_SITE_ID` variables；DB secret 必须使用只读账号（仅 `SELECT`），不得复用应用写账号。运行记录固定 `CMS_ENV=test`，产物 checksum 使用相对文件名，deploy 下载后先执行 `sha256sum -c`。

导出只读，不创建 release/job/outbox；artifact 保留 30 天。deploy 校验 snapshot run 的 workflow 名必须为 `release-snapshot`，再使用该 run id。

暂不自动 `workflow_run`：Worker 发布成功不由 GitHub Actions 触发，自动桥接需要额外事件通道；当前通过手动审批 workflow 生成快照，避免每次 main CI 都产生“无快照”失败。

**Job 与权限**：

| Job | 内容 | 权限/门禁 |
| --- | --- | --- |
| `build` | 校验输入与快照 run 来源 → 下载快照并校验 `release_id`/SHA-256 → `build:release` → 校验 SSG 产物 → 生成 dist checksum 与 identity metadata → 上传 `site-dist-<release_id>-r<attempt>`、checksum、metadata | `contents: read`、`actions: read`；真实快照产物保留 14 天，`sample` 保留 3 天；production 未开启时直接失败 |
| `deploy-dry-run` | 下载产物与校验和 → `sha256sum -c` → 校验 `index.html`/`404.html`/`sitemap.xml`/`robots.txt`/`redirects.json` 与无 `server/` 目录 → 输出部署计划 | 不连接服务器；`sample` 产物只打印警告，不进入任何环境 |
| `deploy-production` | 预留扩展点；校验只能用 `snapshot_source=artifact` → 下载并校验同一产物 → 占位步骤固定 `exit 1` | `if: deploy_mode == 'production' && vars.CMS_DEPLOY_ENABLED == 'true'`；`environment: production`。**生产模式不会出现 skipped 绿灯**：`build` 预检在 `CMS_DEPLOY_ENABLED != true` 时直接失败，因此 production job 被跳过也仍是红色；启用后占位步骤继续固定失败 |

**构建口径**：

- 只执行 `pnpm --filter @cms/site build:release`，不执行 `pnpm build`，也不设置 `CMS_SITE_ALLOW_DEMO_SNAPSHOT=true`；构建步骤会显式检查该变量，出现 `true` 即失败。
- `CMS_SITE_SNAPSHOT` 来自下载的 `release-snapshot.json`（或 `sample` 模式的仓库演示快照）；artifact 中必须**恰好有一个**文件名精确为 `release-snapshot.json` 的文件，缺失、多个或只有其它 `*.json` 都失败，不做任意 JSON 回退。
- `snapshot_run_id` 先用 GitHub API 校验：run 必须属于本仓库、`head_branch=main`、`status=completed`、`conclusion=success`；PR/分支 run、失败 run 或其它仓库的 run 都在下载前失败。
- snapshot artifact 必须恰好包含一个 `release-snapshot.json` 与一个 `release-snapshot.json.sha256`；deploy 在同目录执行 `sha256sum -c` 后才计算/绑定 snapshot hash。
- 构建前 `rm -rf site/dist`，避免 `build:release` 失败后残留旧产物；构建后校验 SSG 关键文件、每个目录 `index.html` 对应的 `page-data.json` 与 `localhost` 泄漏。
- 构建产物只通过 artifact 传递；生产 job 与 dry-run 使用同一份 artifact，不在部署环境重建。
- site-dist 归属独立部署命名空间：`site-dist-<release_id>-r<run_attempt>`、`site-dist-sha256-...`、`site-dist-meta-...`。`release_artifacts` 仍是 Worker 在服务端不可变批次目录的权威记录，deploy 不写回该表；metadata 用 `release_id`、snapshot SHA-256、commit、site base URL、dist manifest SHA-256 建立关联。

**所需 secrets / vars**：

| 名称 | 用途 | 当前是否需要 |
| --- | --- | --- |
| `GITHUB_TOKEN`（自动） | 从 `snapshot_run_id` 下载 artifact | 是；workflow 已限制为 `actions: read` |
| `CMS_DEPLOY_ENABLED`（repository variable） | 生产总开关：`build` 预检要求 `deploy_mode=production` 时必须为 `true`，否则 build 直接失败；`deploy-production` job 也用同一条件。默认不设置即关闭 | 否；生产扩展时设置 |
| `CMS_DEPLOY_HOST` / `CMS_DEPLOY_USER` / `CMS_DEPLOY_SSH_KEY`（Environment secrets，示例名） | 真实部署目标与凭据；也可改用 OIDC 换取短期凭据而不落长期 SSH key | 否；仅在替换占位步骤后使用 |
| `production` Environment 审批人/分支限制 | 生产部署审批与 `main` 限制 | 否；生产扩展时配置 |

**生产模式失败语义**：`deploy_mode=production` 且 `CMS_DEPLOY_ENABLED` 不为 `true` 时，`build` 预检直接 `exit 1`，`deploy-dry-run`/`deploy-production` 因 `needs` 未成功而不会成功，workflow 结论为 failure；不存在“production job skipped、build/dry-run 绿灯、workflow 全绿”的组合。即使总开关为 `true`，占位步骤仍固定 `exit 1`，直到真实部署步骤替换它。

**生产扩展点**（按顺序落地）：

1. 在私有 release runner 手动运行 `release-snapshot.yml`，产出 `cms-site-release-snapshot`；记录 run id。
2. 配置 `production` Environment 的审批人、仅允许 `main`，以及 OIDC 或最小权限 SSH 凭据；不要把长期密钥写进仓库或 workflow。
3. 在 `deploy-production` job 增加 `permissions: id-token: write`（OIDC）或所需最小权限；把最后的占位步骤替换为：备份校验 → 数据库迁移（独立 `cms_migrate` 账号）→ `rsync` 到 `/srv/cms/releases/<release_id>/` → 校验 sha256 → 原子切换 `current` → smoke（见 7.4）。
4. 如需自动触发，增加 `workflow_run`（仅 `main`、仅成功的发布/CI workflow），checkout 必须钉住 `github.event.workflow_run.head_sha` 并校验与触发 run 一致；不要让 fork/PR 进入带 secrets 的部署 job。
5. `deploy.yml` 的 `concurrency` 使用 `deploy-${workflow}-${ref}` 且 `cancel-in-progress: false`，与 `ci.yml` 的取消策略区分，避免部署被新 push 中断。

**已验证/未验证边界**：本 PR 做 YAML 解析、静态 workflow 测试与本地 sample 构建/校验；私有 `cms-release` runner、生产只读 DB 凭据、真实 snapshot artifact 上传和 deploy artifact 模式必须在首次受控 `workflow_dispatch` 中验收，并归档 producer run、deploy run、artifact checksum 与最终 dist checksum 作为上线证据。不在本轮伪造生产运行证据。

### 7.3 数据库迁移

- 迁移由部署流程以独立 `cms_migrate` 账户执行，应用账户无 DDL 权限；迁移 job 单独并发锁，禁止两个部署同时迁移。
- 执行前确认最近备份成功；生产迁移前做数据库快照/备份，失败立即停止部署。
- 命令：`alembic -c backend/alembic.ini upgrade head`；完成后 `alembic current` 校验版本。M0 的 `make migrate` 已提供本地等价命令。
- 采用 expand/contract：先加列/表并保持旧代码可读，再切代码，最后在后续版本删除旧结构；避免滚动发布期间新旧实例不兼容。
- 破坏性变更（删列、改类型、不可逆数据修复）单独评审，并准备恢复方案；不能只依赖 `downgrade()` 作为生产回滚。
- CI 已由 PR #7 的 `mysql-migrations` job 落地：MySQL 8.4 service 上执行 `upgrade head → downgrade base → upgrade head → alembic check`，并验证单 head 与 schema 无漂移。
- `publish_slots` 的种子数据必须由迁移写入（`slot_key='default'`, `version=1`），不得依赖应用启动时隐式创建（data-model 第 12 章）。

### 7.4 发布顺序与回滚

**应用发布顺序**：

1. 预检：CI 全绿、备份成功、磁盘/证书/数据库连接正常、目标版本镜像已存在。
2. 执行数据库迁移；失败则停止。
3. 滚动/重启 API；每实例通过 `/healthz` 与就绪检查后接流量。
4. 部署 Worker（与 API 同版本）；先停止旧 Worker 领取新任务，等待当前租约完成或过期接管。
5. 管理端：上传新构建到 `/srv/cms/admin/<build_id>/`，校验后原子切换 `/srv/cms/admin/current` 符号链接；至少保留上一版本（建议 2 个成功 build），旧 build 按保留策略清理；回滚时切回旧链接，不原地覆盖 `index.html`。
6. smoke：`/healthz`、管理端首页、公开首页、`/public/v1/site`、`/sitemap.xml`、安全响应头、`/docs` 404、`/openapi.json` 访问限制；上传 413 与媒体 MIME/PDF 各验一次。
7. 观察 30 分钟；异常按回滚预案处理。

**两类回滚要区分**：

- **应用回滚**：切回上一个镜像/静态版本；数据库迁移必须向后兼容，否则先恢复数据库（按 6.4 流程）。Worker 必须与 API 同版本回滚。
- **内容回滚**：调用 `POST /api/v1/publishing/rollback`（API-049），创建新的回滚批次并复用目标快照；不重启服务，不修改历史版本。内容回滚与应用回滚可以独立发生。

**发布后的缓存与可见时间**：应用/管理端静态更新需要刷新管理端 `index.html`（`no-store` 通常无需刷新）；公开站点内容由 Worker 激活后刷新 HTML/sitemap/robots/redirects。不要刷新带哈希的静态资源。内容发布/回滚的数据库激活是秒级，但用户可见时间受 CDN HTML TTL/刷新影响，最长约 60 秒；刷新失败按 3.3 的 5 分钟重试、10 分钟升级处理。

### 7.5 后续扩展点

| 扩展点 | 里程碑 | 落点 |
| --- | --- | --- |
| MySQL service container + 迁移往返 | **已落地（PR #7）** | `mysql-migrations` job 在 MySQL 8.4 上执行迁移往返与 schema 漂移检查。 |
| 前端门禁 | **已落地（PR #7 + M2–M4）** | `web` job 执行 frozen install、lint、typecheck、test、组件覆盖率、build、18 张视觉基线与 `check:api`。 |
| 安全扫描 | **已落地（PR #7）**；前端审计待 M5 | Gitleaks 全历史扫描与 pip-audit/OSV 已进入 `ci-gate` required 集合；npm/pnpm audit（AC-SEC-21）待接入。 |
| Python 依赖锁与 SBOM | **已落地（PR #31/#34）** | hashed `requirements.lock`、locked pip-audit 与 CycloneDX SBOM 上传。 |
| 发布链路 E2E | M3/M4 已具备实现 | 登录 → 创建内容 → 审核 → 发布 → 公开读取 → 回滚；产物 checksum 与 HTTP 断言仍需在部署环境执行。 |
| 视觉回归 | **已落地（M2–M4）** | 六类区块 × 375/768/1440 共 18 张基线（Playwright 1.65.2 + Chromium 159.0.8154.6、内置 Noto Sans SC）由 `web` job 执行。 |
| 部署 workflow | **M5 已落地 dry-run** | 独立 `deploy.yml` 手动构建/校验/上传产物，生产 job 为扩展点；环境审批、OIDC、迁移、smoke 尚未接入（见 7.2）。 |
| 公开站点生产构建门禁 | **M5 已接入 dry-run + active release 导出** | `deploy.yml` 只执行 `build:release` + `CMS_SITE_SNAPSHOT`；快照由 `scripts/export_release_snapshot.py` 从 active artifact 原子导出。 |
| 共享限流/可信反代 | M5 | 登录/公开读取/预览限流与 5 秒缓存切共享存储；`CMS_TRUST_PROXY_HEADERS` 只在可信代理后开启，按 4.6 验收。 |
| 备份恢复演练 | M5 | 按 6.4 的命令执行 MySQL + 产物目录恢复，记录 RPO/RTO 与校验输出。 |
| 汇总 required check | **已落地（PR #7）** | `ci-gate` 以 `always()` 汇总全部 required job，任何 skip/cancel/缺失都判失败（ci-gates 第 3 节）。 |

## 8. 上线检查清单

**配置与访问**

- [ ] `CMS_ENV=prod`，`CMS_SECRET_KEY` 由密钥管理注入且 ≥ 32 字符。
- [ ] `CMS_DATABASE_URL` 非 `.env.example` 默认凭据对（user/password 不得同时为 `cms`），使用最小权限账户；以 `CMS_ENV=prod` + 默认 pair 启动必须失败（B-01 实测）。
- [ ] `CMS_COOKIE_SECURE=true`、`CMS_COOKIE_HTTPONLY=true`、`CMS_COOKIE_SAMESITE=lax`。
- [ ] `CMS_ALLOWED_ORIGINS` 仅包含显式 HTTPS 来源，不含 `*`。
- [ ] `/docs` 返回 404；`/openapi.json` 仅内网/CI 可访问。
- [ ] TLS 证书有效，80 重定向 443；用 9.2 的 `curl -sI` 验证 `/`、`/assets/<file>`、`media.example.com/<file>`、`/api/v1/healthz`、`/public/v1/site` 均带 HSTS/CSP/Referrer-Policy/nosniff（含 `add_header` 继承陷阱）；其中 `/public/v1/site` 的 `Referrer-Policy` 必须是 `no-referrer` 且只出现一次。
- [ ] 管理端按 `deploy/nginx/admin.conf.example` 部署：独立域名、`/api/v1/` 反代、HTML `no-store`、哈希资源 `immutable`、`/docs`/`/redoc`/`/openapi.json` 与 `/preview/` 返回 404；响应头使用 `admin-security-headers.conf`（CSP 含 `data:`/`blob:` 本地预览、显式媒体域 `https://media.example.com` 与 `payment=()`），且媒体域与构建期 meta CSP 一致，不得复用公开站点片段。
- [ ] `CMS_PREVIEW_BASE_URL` 指向的 `/preview/` 已反代到 API，未落入静态根；预览响应只有一份 CSP（`default-src 'none'`），且带 `Cache-Control: no-store`、`Referrer-Policy: no-referrer`、`X-Content-Type-Options: nosniff`、`X-Robots-Tag: noindex, nofollow`、HSTS/Permissions-Policy（9.2.1）。
- [ ] 媒体独立域名（或独立 `/media/` 路径）已生效：PDF 返回 `Content-Disposition: attachment` 与 `X-Content-Type-Options: nosniff`；图片返回正确 `Content-Type`；管理端不同域执行媒体脚本（AC-SEC-14）。
- [ ] `CMS_TRUST_PROXY_HEADERS=true` 只在 API 仅经可信入口代理可达时设置；入口代理用 `$remote_addr` 覆盖 `X-Forwarded-For`，Uvicorn `--forwarded-allow-ips` 不含 `*`；伪造 XFF 的直连请求不能改变限流键（AC-SEC-16）。
- [ ] 登录/公开读取/预览限流与 5 秒公开缓存已切共享存储；双 worker 下 429 合计计数不被放大，重启 worker 后计数保留（AC-SEC-16，按 4.6.5）。
- [ ] 审计账号按 4.4/9.2.4 划分：`cms_app` 对 `audit_logs` 仅 `SELECT/INSERT`，`SHOW GRANTS` 无 `UPDATE/DELETE`；清理任务使用独立账号（AC-SEC-18/B-04）。

**拓扑与发布**

- [ ] API 仅监听本机/私网；MySQL 不对公网开放；Nginx 静态目录只读。
- [ ] `releases`、`media`、`admin/<build_id>`、`admin/current`、`current` 目录权限与磁盘容量满足保留策略；管理端回滚保留上一版本。
- [ ] 发布 Worker 与 API 同版本，租约/重试/死信/优雅退出配置完成。
- [ ] 发布 smoke：创建批次 → 构建 → 激活 → 公开页面/sitemap/robots 正确。
- [ ] 公开站点每个内容路由的 `index.html` 都有同目录非空 `page-data.json`；用 `find web/site/dist -name index.html` 与 `-name page-data.json` 逐个核对，不允许只有顶层 `page-data.json`。
- [ ] 回滚 smoke：回滚到上一个成功批次，线上与目标快照一致，幂等键防重复。
- [ ] 失败演练：构建失败/租约丢失/指针同步失败/active 更新失败不产生混合或损坏内容，公开 API 保持旧 active，失败批次可重试；`pending/unknown` 修复 SLA 已验证（B-02）。

**可观测与安全**

- [ ] `/healthz` 存活探针接入；数据库/Worker/公开站点有独立检查。
- [ ] 日志含 `request_id`，敏感字段已脱敏，审计保留 180 天；应用账号对 `audit_logs` 无 UPDATE/DELETE，清理任务独立账号（B-04）。
- [ ] 5xx、延迟、发布失败、队列积压、Worker 心跳、磁盘、备份、证书告警已配置。
- [ ] 备份任务成功，binlog 归档间隔 ≤ 1 分钟且离机保存；完成一次隔离环境恢复演练并记录 RPO/RTO。
- [ ] 依赖/密钥扫描通过（PR #7 已落地）；无高危漏洞与泄漏密钥。
- [ ] P1 安全项按 M5 关闭口径归档：AC-SEC-14/16/17/18/19 的 9.1 映射表、部署后 smoke 输出、依赖扫描 CI 结果、审计授权与可用性签收记录可追溯。
- [ ] 管理端 `Cache-Control: no-store`；公开 HTML 短缓存、哈希资源长缓存；上传 413 与媒体 MIME/PDF smoke 通过。

**CI/CD**

- [ ] PR required checks 全绿，分支保护生效；`ci-gate` 已覆盖 skip/cancel/缺失（PR #7），Web 覆盖率与 18 张视觉基线已启用。
- [ ] `deploy.yml` 手动 dry-run 已跑通：`build:release` 构建、sha256 校验、`site-dist` artifact 上传与 `deploy-dry-run` 全部成功；`sample` 产物未被当作发布产物。
- [ ] 生产失败语义已验证：`deploy_mode=production` + `CMS_DEPLOY_ENABLED` 未开启时 `build` 预检失败、workflow 红色；开启后占位部署步骤仍固定失败，不存在 skipped 绿灯。
- [ ] 部署 workflow 仅 main/手动触发，环境审批与 secrets 隔离；启用自动 `workflow_run` 后 checkout 钉住 CI 验证的 `workflow_run.head_sha`。
- [ ] 公开站点生产构建只走 `build:release`：`CMS_SITE_SNAPSHOT` 指向目标发布批次，缺失时命令非 0 退出；构建前已清理 `web/site/dist` 或使用干净工作区（失败构建不会自动清理旧产物）；构建日志与流程中没有 `CMS_SITE_ALLOW_DEMO_SNAPSHOT=true`，部署产物不是 `fixtures/demo-release.json` 的演示内容（M5 上线阻断）。
- [ ] 迁移在备份后执行，失败可中止；`mysql-migrations` 门禁（PR #7）通过。
- [ ] 部署后 smoke（含 9.2 的安全头/媒体/审计/限流检查）与 30 分钟观察完成，回滚镜像/静态版本可用；单机可用性偏差已签收（B-05）。

## 9. M5 安全验收 AC 映射与验证命令

本节把 M5 验收涉及的 AC-SEC-14/16/17/18/19 映射到仓库内的配置/文档位置与可执行命令。**部署前无法真实执行的服务端响应头、数据库权限与双 worker 行为，一律标注为“部署后验收”，本文与 PR 不伪造输出。** 本地/CI 能验证的项在 9.3 给出实际命令与证据边界。

### 9.1 AC 映射表

| AC | 验收点 | 文档/配置位置 | 验证命令 | 本轮证据与状态 |
| --- | --- | --- | --- | --- |
| AC-SEC-14 | PDF `Content-Disposition: attachment`、媒体 `X-Content-Type-Options: nosniff`、媒体域/路径分离 | 6.3；`deploy/nginx/site.conf.example` 的 media server；`CMS_MEDIA_BASE_URL` 生产 HTTPS 校验 | 9.2.2 | 配置模板已提交；真实响应头**部署后验收**；`backend/tests/test_main.py::test_production_requires_https_media_base_url` 由 PR CI 执行 |
| AC-SEC-16 | 登录/公开/预览限流共享存储；真实 IP 与可信代理链 | 4.6、7.2；`deploy/nginx/site.conf.example` 的 `X-Forwarded-For $remote_addr`；Uvicorn `--forwarded-allow-ips` | 9.2.3 | 现有 XFF/429 行为由 `backend/tests/test_public.py::test_preview_route_headers_binding_rate_limit_and_no_token_logging` 在 PR CI 覆盖；共享存储、双 worker、伪造 XFF 与故障降级**部署后验收** |
| AC-SEC-17 | 审计字段与事件覆盖 | 5.2、4.4；`backend/app/models.py` 的 `AuditLog` | 9.2.4 | 事件写入由 `test_review_action_matrix_audits_transition`、`test_long_request_id_is_persisted_in_audit` 在 PR CI 覆盖；**当前 `audit_logs` 没有 `ip`/`user_agent` 列，AC-SEC-17 未关闭**，需后续迁移与代码变更（不在本 PR 范围） |
| AC-SEC-18 / B-04 | 审计只追加、180 天保留、最小权限账号 | 4.4、9.2.4；DBA 执行授权 | 9.2.4 | 授权 SQL 已给出；`SHOW GRANTS`、UPDATE/DELETE 拒绝与清理任务**部署后验收** |
| AC-SEC-19 | CSP、HSTS、Permissions-Policy、nosniff，覆盖公开端/管理端/各 location 与预览路由 | 6.2/6.3；`deploy/nginx/security-headers.conf`；`deploy/nginx/public-api-headers.conf`；`deploy/nginx/preview-headers.conf`；`deploy/nginx/site.conf.example`；`deploy/nginx/admin-security-headers.conf`；`deploy/nginx/admin.conf.example` | 9.2.1 | 安全头模板已提交，`scripts/check_nginx_templates.sh --static` 的片段/关键头断言与本地 `nginx:1.28-alpine` 的 `nginx -t`/回环 `curl` 校验已通过（见 9.3）；预览 `/preview/` 反代、单份 CSP、`/public/v1/` 的 `Referrer-Policy: no-referrer` 与管理端 CSP/缓存检查已写入 9.2.1；真实部署环境的响应头与 Report-Only 违规样本**部署后验收** |

### 9.2 部署后 smoke 命令与期望输出

以下命令在部署环境执行；`<...>` 必须替换为实际域名、文件名或 ID。命令只读或触发一次无害请求，不修改业务数据。

#### 9.2.1 AC-SEC-19：SSG 静态安全头

```bash
# 公开首页：HSTS、CSP、nosniff、Referrer-Policy、Permissions-Policy 必须全部存在
curl -sI https://www.example.com/ | grep -iE '^(HTTP/|strict-transport-security:|content-security-policy:|x-content-type-options:|referrer-policy:|permissions-policy:)'
```

期望输出（顺序可不同，值必须匹配）：

```text
HTTP/2 200
strict-transport-security: max-age=31536000; includeSubDomains
content-security-policy: default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' https://media.example.com; font-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'
x-content-type-options: nosniff
referrer-policy: strict-origin-when-cross-origin
permissions-policy: camera=(), microphone=(), geolocation=()
```

```bash
# 覆盖范围：首页、带哈希资源、sitemap/robots、公开 API、管理端都必须带安全头
for url in \
  "https://www.example.com/" \
  "https://www.example.com/assets/<hashed-asset>" \
  "https://www.example.com/sitemap.xml" \
  "https://www.example.com/public/v1/site" \
  "https://admin.example.com/"; do
  echo "== $url"
  # API/预览用 GET 看响应头，避免 HEAD 被 405；静态资源用 GET 同样成立。
  curl -s -D - -o /dev/null "$url" | grep -iE '^(HTTP/|content-security-policy:|x-content-type-options:|referrer-policy:|permissions-policy:)' || true
done
```

期望：每个 URL 至少返回 `content-security-policy`、`x-content-type-options: nosniff`、`referrer-policy`、`permissions-policy`；`/assets/` 与媒体域这类声明了 `add_header` 的 location 不得因继承陷阱丢失安全头。其中 `/public/v1/site` 的 `referrer-policy` 必须是 `no-referrer`，不能被放宽为 `strict-origin-when-cross-origin`。

```bash
# 公开 API：Referrer-Policy 必须保留 API 的 no-referrer，且只能出现一次
curl -s -D - -o /dev/null "https://www.example.com/public/v1/site" \
  | grep -iE '^(HTTP/|content-security-policy:|strict-transport-security:|x-content-type-options:|referrer-policy:|permissions-policy:)'
curl -s -D - -o /dev/null "https://www.example.com/public/v1/site" \
  | grep -ci '^referrer-policy:'
```

期望输出（顺序可不同；第二条命令的计数必须为 `1`）：

```text
HTTP/2 200
content-security-policy: default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' https://media.example.com; font-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'
strict-transport-security: max-age=31536000; includeSubDomains
x-content-type-options: nosniff
referrer-policy: no-referrer
permissions-policy: camera=(), microphone=(), geolocation=()
```

若返回 `referrer-policy: strict-origin-when-cross-origin`，说明 `/public/v1/` 误用了标准安全头片段；若计数为 `2`，说明上游与 Nginx 各下发了一份 Referrer-Policy。两种情况都按 `deploy/nginx/public-api-headers.conf` 的用法修正后重跑。

```bash
# 管理端：必须使用管理端专用 CSP（含 data:/blob: 与 payment=()），HTML 不缓存
curl -sI https://admin.example.com/ \
  | grep -iE '^(HTTP/|strict-transport-security:|content-security-policy:|x-content-type-options:|referrer-policy:|permissions-policy:|x-frame-options:|cache-control:)'
curl -sI "https://admin.example.com/assets/<hashed-asset>" \
  | grep -iE '^(HTTP/|cache-control:|content-security-policy:|strict-transport-security:)'
```

期望：`content-security-policy` 为管理端策略 `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' https://media.example.com data: blob:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'`；`permissions-policy: camera=(), microphone=(), geolocation=(), payment=()`；`x-frame-options: DENY`；HTML 为 `cache-control: no-store`；`/assets/` 为 `public, max-age=31536000, immutable` 且仍带 CSP/HSTS。同时确认 `/docs`、`/redoc`、`/openapi.json`、`/preview/` 均返回 404（可沿用 9.3 的循环断言）。若管理端返回公开站点 CSP（`img-src 'self' https://media.example.com`、无 `data:`/`blob:`），说明误用了 `security-headers.conf`；若 `img-src` 缺少媒体域，说明 `CMS_MEDIA_BASE_URL` 与模板不一致或前端 meta 尚未完成 handoff；若 `/assets/` 丢失 CSP/HSTS，说明管理端 location 漏 include `cms-admin-security-headers.conf`。

```bash
# 若采用 Report-Only 灰度，确认报告头存在且强制 CSP 尚未同时启用
curl -sI https://www.example.com/ | grep -i '^content-security-policy-report-only:'
```

期望：灰度期返回 `content-security-policy-report-only`；切强制后该头移除、`content-security-policy` 存在。浏览器控制台/报告端点应无阻断性违规；CSP 报告样例归档。

```bash
# 预览：/preview/ 必须反代到 API（不能落到静态根 404）；只允许 API 下发的一份 CSP
curl -s -D - -o /dev/null -H "X-Preview-Token: <preview-token>" \
  "https://www.example.com/preview/page/<page_id>" \
  | grep -iE '^(HTTP/|content-security-policy:|cache-control:|referrer-policy:|x-content-type-options:|x-robots-tag:|strict-transport-security:|permissions-policy:)'
curl -s -D - -o /dev/null -H "X-Preview-Token: <preview-token>" \
  "https://www.example.com/preview/page/<page_id>" \
  | grep -ci '^content-security-policy:'
```

期望：`HTTP/2 200`（不是 404）；`content-security-policy` 为 API 的 `default-src 'none'; img-src https: data:; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'`；`cache-control: no-store`；`referrer-policy: no-referrer`；`x-content-type-options: nosniff`；`x-robots-tag: noindex, nofollow`；HSTS 与 Permissions-Policy 存在。第二条命令的计数必须为 `1`：若为 `2`，说明 Nginx 又加了一份 CSP，违反“预览专用头不叠加”的约定。

> 预览 token 属于敏感凭证：命令历史、CI 日志与截图不得保留真实 token；验收后用短 TTL 让其自然失效。

#### 9.2.2 AC-SEC-14：媒体交付头与媒体域分离

```bash
# PDF：必须下载而不是内联渲染
curl -sI "https://media.example.com/<storage-key>.pdf" | grep -iE '^(HTTP/|content-type:|content-disposition:|x-content-type-options:|cache-control:)'
```

期望：

```text
HTTP/2 200
content-type: application/pdf
content-disposition: attachment
x-content-type-options: nosniff
```

```bash
# 图片：正确 MIME、无 Content-Disposition、有 nosniff
curl -sI "https://media.example.com/<storage-key>.png" | grep -iE '^(HTTP/|content-type:|content-disposition:|x-content-type-options:)'
```

期望：`content-type: image/png`；不出现 `content-disposition`；出现 `x-content-type-options: nosniff`。

```bash
# 禁止 SVG/HTML 同域直出：应返回 404/403，而不是 image/svg+xml 或 text/html
curl -sI "https://media.example.com/<storage-key>.svg" | head -1
curl -sI "https://media.example.com/<storage-key>.html" | head -1
```

期望：`HTTP/2 404`（或 403）；不得返回 200 与可执行 MIME。

```bash
# 媒体域分离：管理端域名不应提供可执行的媒体文件
curl -sI "https://admin.example.com/media/<storage-key>.pdf" | head -1
```

期望：`HTTP/2 404`（或 403），或管理端 SPA 返回 HTML 壳；不得返回 `content-type: application/pdf` 或 `content-disposition: attachment`。

```bash
# 页面引用应指向媒体域（若页面无图片，改用带封面/图片的文章）
curl -fsS https://www.example.com/ | grep -o 'https://media\.example\.com/[^" ]*' | head -n 3
```

期望：输出至少一个 `https://media.example.com/...` 地址；若为空，检查 `CMS_MEDIA_BASE_URL` 与发布快照中的媒体 URL。

```bash
# 生产媒体 URL 必须是 https（CI/本地有后端依赖时执行）
pytest -q backend/tests/test_main.py::test_production_requires_https_media_base_url
```

期望：`1 passed`。

#### 9.2.3 AC-SEC-16：真实 IP、可信反代与共享限流

```bash
# API 只能监听回环/私网（读取进程信息可能需要 root）
sudo ss -lntp | grep ':8000'
```

期望：`127.0.0.1:8000`（或私网地址），不能是 `0.0.0.0:8000`/`[::]:8000`。

```bash
# Nginx 必须覆盖 XFF，不能追加；real_ip 只信任 CDN/LB 网段
sudo nginx -T 2>/dev/null | grep -nE 'proxy_set_header X-Forwarded-For|proxy_set_header X-Forwarded-Proto|set_real_ip_from'
```

期望：出现 `proxy_set_header X-Forwarded-For $remote_addr;` 与 `X-Forwarded-Proto $scheme`；不得出现 `$proxy_add_x_forwarded_for`；`set_real_ip_from` 只包含明确 CDN/LB 网段。

```bash
# Uvicorn 只信任入口代理
ps -eo args | grep '[u]vicorn app.main:app' | grep -o -- '--forwarded-allow-ips=[^ ]*'
```

期望：`--forwarded-allow-ips=127.0.0.1`（或入口代理私网地址），不能是 `*`。

```bash
# 伪造 XFF 经代理：130 次请求应共享同一 IP 桶，120 次 200 后 10 次 429。
# 前提：站点已有 active 发布，且 130 次请求在同一个 60 秒窗口内完成；
# 网络较慢时用并发（xargs -P）或在 staging 临时降低 CMS_PUBLIC_RATE_LIMIT 验证。
for i in $(seq 1 130); do
  curl -s -o /dev/null -w '%{http_code}\n' \
    -H "X-Forwarded-For: 198.51.100.$i" \
    "https://www.example.com/public/v1/site?cb=$i"
done | sort | uniq -c
```

期望：`120 200` 与 `10 429`。若出现远超 120 个 200，说明代理未覆盖 XFF 或应用未按真实 IP 计数，必须停止上线。

```bash
# 应用端口不得从公网/其它主机直连（在外部主机执行）
curl -sS --max-time 3 "http://<app-private-ip>:8000/public/v1/site"
```

期望：连接超时/拒绝（`curl: (7)` 或 `(28)`）；若返回 200，说明 API 可被绕过代理直连，`CMS_TRUST_PROXY_HEADERS` 不得开启。

```bash
# 共享 Redis（若选 Redis）：连通性与键规范
redis-cli -u "$CMS_REDIS_URL" PING
redis-cli -u "$CMS_REDIS_URL" --scan --pattern 'cms:rl:*' | head
redis-cli -u "$CMS_REDIS_URL" TTL "$(redis-cli -u "$CMS_REDIS_URL" --scan --pattern 'cms:rl:*' | head -1)"
```

期望：`PONG`；能扫描到 `cms:rl:<site_id>:<scope>:...` 键；TTL 为正且不超过窗口 + 5 秒。

```bash
# 共享计数跨 worker：先耗尽限额，再重启一个 API worker，同窗口内仍应 429
curl -s -o /dev/null -w '%{http_code}\n' https://www.example.com/public/v1/site
```

期望：同一限流窗口内返回 429；若重启后立即恢复 200，说明计数仍在进程内。

```bash
# 故障降级（仅 staging）：Redis 不可用时登录 fail-closed，公开读取按既定策略并告警
sudo systemctl stop redis
curl -s -o /dev/null -w '%{http_code}\n' -X POST https://admin.example.com/api/v1/auth/login \
  -H 'Content-Type: application/json' -H 'Origin: https://admin.example.com' \
  -d '{"email":"nobody@example.com","password":"wrong"}'
sudo systemctl start redis
```

期望：停止 Redis 期间登录返回 429 或 503（不得静默放行）；恢复后告警关闭、计数与缓存无脏数据。

#### 9.2.4 AC-SEC-17/18/B-04：审计字段与只追加权限

先解释一个 MySQL 限制：**MySQL 不支持“先授予 `cms.*` 的 UPDATE/DELETE，再在 `audit_logs` 上 REVOKE”这种表级负授权**；必须按业务表逐表授权，或把审计写入收敛到 `DEFINER` 存储过程后只授予 `EXECUTE`。下面给出可执行的逐表授权生成方式。

```sql
-- 以 DBA 执行：生成除 audit_logs 外的业务表授权语句，人工审核后执行
SELECT CONCAT(
  'GRANT SELECT, INSERT, UPDATE, DELETE ON cms.', table_name,
  ' TO ''cms_app''@''10.%'';'
)
FROM information_schema.tables
WHERE table_schema = 'cms'
  AND table_type = 'BASE TABLE'
  AND table_name NOT IN ('audit_logs', 'alembic_version');
```

```sql
-- 审计表只允许插入与查询；应用账号无 UPDATE/DELETE
GRANT SELECT, INSERT ON cms.audit_logs TO 'cms_app'@'10.%';

-- 清理账号只允许按保留窗口删除审计行
GRANT SELECT, DELETE ON cms.audit_logs TO 'cms_audit_cleanup'@'10.%';

-- 备份账号只读；MySQL 8.4 用 BINLOG MONITOR，8.0 用 REPLICATION CLIENT，按版本二选一
GRANT SELECT, RELOAD, BINLOG MONITOR ON *.* TO 'cms_backup'@'10.%';
-- GRANT SELECT, RELOAD, REPLICATION CLIENT ON *.* TO 'cms_backup'@'10.%';
```

```bash
# 权限审查：期望 audit_logs 只有 SELECT/INSERT，没有 UPDATE/DELETE
mysql -u root -p -e "SHOW GRANTS FOR 'cms_app'@'10.%'"
```

```sql
-- 以 cms_app 连接执行，期望两条都被拒绝（ERROR 1142）
UPDATE cms.audit_logs SET action = 'tampered' WHERE id = UUID_TO_BIN('<audit_id>');
DELETE FROM cms.audit_logs WHERE id = UUID_TO_BIN('<audit_id>');
```

期望：`ERROR 1142 (42000): UPDATE command denied to user 'cms_app'@...`；DELETE 同样被拒绝。若任一成功，AC-SEC-18/B-04 不通过。

```sql
-- 只追加与字段核对：登录失败后应出现审计行；当前已知缺口是缺少 ip/user_agent 列
SELECT action, request_id, occurred_at, resource_type
FROM cms.audit_logs
ORDER BY occurred_at DESC
LIMIT 5;
```

期望：能看到 `auth.login_failed`、内容状态迁移、发布/回滚等事件；`request_id` 非空；`redacted_diff` 不含密码、令牌或正文。**当前 `audit_logs` 没有 `ip`/`user_agent` 列，无法满足 AC-SEC-17 对 IP/User-Agent 的要求；这是未关闭项，需要后续迁移与应用代码修改，本 PR 不伪造这两列的证据。**

```sql
-- 180 天保留：清理账号只删除过期行；先 SELECT 计数再 DELETE
SELECT COUNT(*) FROM cms.audit_logs WHERE occurred_at < UTC_TIMESTAMP() - INTERVAL 180 DAY;
DELETE FROM cms.audit_logs WHERE occurred_at < UTC_TIMESTAMP() - INTERVAL 180 DAY LIMIT 1000;
```

期望：清理账号能删除过期行、不能 UPDATE；删除后最新审计与 180 天内记录保留，操作写入变更记录。

### 9.3 本轮可执行证据与边界

**CI 覆盖边界**：`ci.yml` 没有 Nginx 模板 job，`deploy/nginx/*.conf` 的片段一致性、语法与响应头行为不在 PR CI 中执行；本节命令与 `scripts/check_nginx_templates.sh` 都是本地或发布前手工校验，不能作为 `ci-gate` 证据。

本轮改动的可执行证据以静态/解析级为主；Nginx 模板另有本地容器校验（见本节末尾），都不替代 9.2 的部署后验收：

```bash
# 1) deploy.yml 可被 YAML 解析，job 名称固定
python3 - <<'YAML_CHECK_EOF'
import yaml
with open('.github/workflows/deploy.yml', encoding='utf-8') as f:
    data = yaml.safe_load(f)
print(sorted(data['jobs']))
YAML_CHECK_EOF
# 期望：['build', 'deploy-dry-run', 'deploy-production']

# 2) 安全头模板包含五项必需头，且 img-src 未使用 https: 通配
grep -E 'Strict-Transport-Security|X-Content-Type-Options|Referrer-Policy|Permissions-Policy|Content-Security-Policy' deploy/nginx/security-headers.conf
grep -n "img-src 'self' https://media.example.com" deploy/nginx/security-headers.conf

# 3) 媒体模板包含 PDF 下载头、nosniff 与独立媒体域
grep -nE 'server_name media\.example\.com|Content-Disposition "attachment"|default_type application/octet-stream' deploy/nginx/site.conf.example

# 4) 预览反代与头部分层：/preview/ location、预览片段、public API 去重
grep -nE 'location /preview/|cms-preview-headers\.conf|proxy_hide_header X-Content-Type-Options' deploy/nginx/site.conf.example
if grep -Eq '^[[:space:]]*add_header[[:space:]]+Content-Security-Policy' deploy/nginx/preview-headers.conf; then
  echo "::error::预览片段不得添加 CSP，否则会与 API 响应叠加"; exit 1
fi
grep -n 'X-Robots-Tag' deploy/nginx/preview-headers.conf
# 公开 API 必须使用固定 no-referrer 的专用片段，且不得回退到标准片段
grep -n 'Referrer-Policy "no-referrer"' deploy/nginx/public-api-headers.conf
grep -n 'cms-public-api-headers\.conf' deploy/nginx/site.conf.example
grep -nE 'img-src .*https://media\.example\.com data: blob:|payment=\(\)' deploy/nginx/admin-security-headers.conf
grep -nE 'root /srv/cms/admin/current|try_files \$uri /index\.html|Cache-Control "no-store"|max-age=31536000, immutable' deploy/nginx/admin.conf.example
grep -nE 'location = /(docs|redoc|openapi\.json) \{ return 404; \}' deploy/nginx/admin.conf.example
grep -n 'cms-admin-security-headers\.conf' deploy/nginx/admin.conf.example
if grep -Rn '/srv/cms/current' deploy/nginx .github/workflows/deploy.yml; then
  echo "::error::仍引用 /srv/cms/current，规范路径为 /srv/cms/releases/current"; exit 1
fi
if awk '/location \/public\/v1\/ \{/,/^    \}/' deploy/nginx/site.conf.example | grep -q 'cms-security-headers.conf'; then
  echo "::error::/public/v1/ 必须使用专用片段，不能 include 标准片段"; exit 1
fi

# 5) Nginx 模板：CSP 片段一致性、关键头与预览/public API 分层（CI 不覆盖）
scripts/check_nginx_templates.sh --static
# 有 Docker 时追加 nginx -t 与回环 curl 响应头断言（默认 nginx:1.28-alpine，可用 NGINX_IMAGE 覆盖）
scripts/check_nginx_templates.sh --docker

# 6) 工作区无空白错误
git diff --check
```

```bash
# 7) 本地流水线 smoke：仅用 sample 快照验证 build:release 与产物校验，不是发布产物
cd web
rm -rf site/dist
CMS_SITE_SNAPSHOT="$PWD/site/fixtures/demo-release.json" \
CMS_SITE_BASE_URL=https://www.example.com \
  pnpm --filter @cms/site build:release
cd site/dist
find . -type f -print0 | sort -z | xargs -0 sha256sum > /tmp/site-dist.sha256
sha256sum -c /tmp/site-dist.sha256 | tail -1
```

本轮实际结果（2026-12-02，M5 分支）：`build:release` 退出码 0，SSG 产出 9 个页面与 404/sitemap/robots/redirects；每个 `index.html` 都有同目录 `page-data.json`（共 9 个 `page-data.json`）；生成 31 个文件，`sha256sum -c` 全部 `OK`。该产物来自 `sample` 快照，**只能证明构建链与校验步骤可执行，不能当作生产内容或上线证据**。

本轮还用同一脚本对管理端模板做了本地容器验证（2026-12-02）：用 `nginx:1.28-alpine`（本机已有镜像 `docker.m.daocloud.io/library/nginx:1.28-alpine`，通过 `NGINX_IMAGE` 指定）加载按 `deploy/nginx/site.conf.example` 与 `deploy/nginx/admin.conf.example` 改造的回环配置（只替换监听端口、证书、静态根与 upstream 端口；upstream 用 mock 模拟 FastAPI 的公开/预览/管理 API 头），`nginx -t` 通过；`admin.example.com` 首页返回管理端 CSP（含 `data:`/`blob:` 本地预览、显式 `https://media.example.com` 媒体域与 `payment=()`）及 `Cache-Control: no-store`，`/assets/app.js` 返回 `public, max-age=31536000, immutable` 且保留 CSP，`/api/v1/site` 反代保留 `no-store` 且 `Referrer-Policy` 只有一份，`/docs`、`/redoc`、`/openapi.json` 与 `/preview/` 返回 404。该验证只证明模板的加载与响应头行为，不替代真实部署环境的管理端验收。

本轮还针对 `/public/v1/` 的 Referrer-Policy 修复做了本地 Nginx 行为验证（2026-12-02）：用 `nginx:1.28-alpine` 加载按 `deploy/nginx/site.conf.example` 改造的回环配置（仅替换监听地址、证书与 upstream 端口；upstream 用 mock 返回与 API 相同的 `Referrer-Policy: no-referrer`/`X-Content-Type-Options: nosniff`），`nginx -t` 通过；`curl -sI http://127.0.0.1:18080/public/v1/site` 返回 `Referrer-Policy: no-referrer` 且该头计数为 `1`，`/` 对照仍返回 `strict-origin-when-cross-origin`。该验证只证明模板的 `add_header` 继承、`proxy_hide_header` 去重与专用片段取值，不替代 9.2.1 对真实 API 响应的部署后验收。上述本地校验可用 `scripts/check_nginx_templates.sh --docker` 复现（需要 Docker；CI 不执行该脚本）。

本轮还用本地 bash 模拟了生产预检与快照文件名逻辑：`deploy_mode=production` + `CMS_DEPLOY_ENABLED` 未设置时 exit 1，设置为 `true` 时通过；artifact 只有 `other.json` 时 `matches=0` 失败，两个 `release-snapshot.json` 时 `matches=2` 失败，恰好一个时通过。快照 run 来源校验使用 GitHub API 元数据（`repository.full_name` / `head_branch` / `status` / `conclusion`），本轮用 `main` 上成功的 run `46844345269` 与 `m5/deploy` 上的 run `46842934192` 验证了正/反例字段。

**证据边界**：以上只证明文件存在、语法可解析、关键配置项齐全、构建链可执行、脚本分支逻辑可模拟，以及本地 Nginx 对模板的加载与响应头行为；不证明生产部署环境的 Nginx 实际加载、真实 API 响应头下发、数据库权限已生效、共享限流已运行。9.2 的服务端命令必须在部署/预发环境执行并归档输出；PR 的 `ci-gate` 只覆盖现有测试与文档/构建门禁，不包含 `deploy/nginx/` 模板校验；9.3 的 `scripts/check_nginx_templates.sh` 需在本地或发布前手工执行。

## 10. 未决事项

以下事项不阻塞本文评审，但必须在对应里程碑前确定：

1. **部署形态**：systemd 单机还是容器/编排；镜像仓库与主机管理方式（D-01/D-09）。
2. **域名方案**：管理端独立域名还是同域 `/admin/`；API 是否独立域名（D-03）。
3. **CDN / 对象存储供应商**：媒体与发布产物的迁移时间表（D-04，spec 第 15 章）。
4. **可观测性栈**：日志、指标、告警、追踪的选型与保留周期（D-07）。
5. **共享限流存储**：多实例上线前必须确定 Redis 或 MySQL 方案、键规范、TTL、故障语义与监控（D-11，见 4.6.3）；同时确定多跳可信代理链的解析加固方案。
6. **备份工具与保留策略**：全量/增量、异地保存、加密与演练频率（D-10）；6.4 已给出可执行命令，工具最终选型仍需评审。
7. **Worker 配置命名与入口**：已实现 `CMS_RELEASE_ROOT` 与 `CMS_RELEASE_LEASE_SECONDS`；`CMS_WORKER_ID`、`CMS_WORKER_POLL_INTERVAL_SECONDS`、`CMS_RELEASE_RETENTION` 等调度变量仍待落地（D-05/D-08）。
8. **管理端生产路径**：M2 部署评审确认 Vite `base` 与 Nginx 路由（D-03）。
9. **发布保留数量与磁盘预算**：结合 500 页构建产物大小与发布频率测算（D-10/D-13）。
10. **是否需要多实例/只读副本**：当前应用连接主库；引入副本时必须明确发布指针与读一致性策略（2.3）。
11. **发布激活顺序的源文档同步**：3.1 已给出统一协议（DB CAS → 指针同步 → active 确认）；spec 7.6 与 data-model 7.5 需在 M3 实现前同步修订。若评审否决该协议，必须在 B-02 记录替代方案（如显式 `serving_release_id`）及故障注入结果，不能保留两套顺序。
12. **M5 阻断项责任与排期**：B-01（默认数据库凭据硬校验）、B-04（审计只追加授权）、B-05（可用性偏差签收）需要明确负责人和完成日期；B-02 已由 M3/M4 实现并待 QA 证据；B-03 已落地（PR #7）。全部关闭前不得上线。
13. **CSP 图片白名单跨轨跟踪**：当前 `safeImageSrc` 仍允许任意 `https://` 图片，而 6.2 的 `img-src` 目标态只允许 `'self'` 与媒体域；必须在切强制 CSP 前收紧代码白名单或同步维护显式域名清单，不得用 `https:` 通配放开。
14. **AC-SEC-17 审计字段缺口**：`audit_logs` 当前没有 `ip`/`user_agent` 列，IP 只用于登录限流键，不落审计；需要新增迁移与写入逻辑，M5 安全验收前关闭。
15. **审计保留清理任务**：180 天清理的存储过程/定时任务尚未实现；4.4 与 9.2.4 给出授权与验证方式，落地时补迁移/部署脚本。
16. **发布快照导出**：`release-snapshot.yml` 已定义生成与上传路径；首次生产使用前需在私有 `cms-release` runner 完成一次受控 run，并归档 artifact/run 证据。
17. **生产部署目标与凭据**：目标主机、OIDC/SSH 凭据、`CMS_DEPLOY_ENABLED` 开关与 `production` Environment 审批未配置；`deploy-production` 保持占位失败，启用前不得视为可上线。
18. **M5 安全验收结论**：`docs/m5-security-acceptance.md` 当前结论为 **NOT PASS**（P0/P1 未关闭项见该记录）；本 PR 只补部署 workflow/文档与 smoke 命令，不能改变该结论。复验需在最新 `main` 上重跑 CI，并归档 9.2 的部署后证据。

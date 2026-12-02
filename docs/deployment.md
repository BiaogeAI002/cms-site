# cms-site 部署方案（M4）

- **文档状态**：方案设计稿，未实际部署，不包含基础设施代码
- **基线**：`main` @ `4393cfd`（PR #7、#8、#10、#12 已合入；PR #9 开放中、未合入）；本分支基于 `a6f7101`，仅修改本文
- **日期**：2026-12-02
- **关联文档**：[产品与技术规格](./spec.md)、[数据模型](./data-model.md)、[安全验收标准](./security-ac.md)、[CI 门禁](./ci-gates.md)、[验收测试计划](./acceptance-tests.md)、[API 契约](../contracts/openapi.yaml)

**标记约定**：

- **已实现**：当前 `main` 可验证的行为。
- **设计中**：规格、数据模型或契约已定义，代码在 M2–M3 落地（M1 认证/内容/媒体已由 PR #8 落地；主要是发布 Worker、公开端与审核流程）。
- **假设 D-xx**：本文推进所需、但仓库尚无实现或选型的事项；上线前必须评审确认。

> 当前 `main` 已实现 M1 认证、内容与媒体端点（PR #8）；审核、发布、预览、公开端与 SEO 等仍按 `contracts/openapi.yaml` 在 M2–M3 落地。本文不会把设计中的能力描述为已可用。

## 1. 当前实现边界与假设

### 1.1 已实现 / 未实现

| 能力 | 当前状态 | 依据 |
| --- | --- | --- |
| 后端骨架 | **已实现**：`create_app`、`/healthz`、统一错误结构、`X-Request-ID`、CORS 白名单、请求体上限中间件、认证/CSRF 依赖、生产配置校验 | `backend/app/main.py`、`backend/app/errors.py`、`backend/app/api/body_limit.py`、`backend/app/security/`、`backend/app/config.py` |
| 业务 API | **M1 部分实现（PR #8）**：登录/登出/当前用户、站点/导航、频道、页面、文章、标签与媒体 CRUD 已可用；审核、发布、预览、公开端与 SEO 端点仍按契约在 M2/M3 落地 | `backend/app/api/`、`contracts/openapi.yaml`、`scripts/check_contract.py` |
| 数据库 | 引擎与会话工厂**已实现**；迁移已有 `0001_baseline` + `0002_m1_identity_content_media`（身份/内容/媒体表）；发布相关表按 data-model 在 M2/M3 迁移 | `backend/app/db.py`、`backend/alembic/versions/`、`docs/data-model.md` |
| 发布 Worker | **未实现**，只有领域说明：不可变快照、outbox/job_runs 租约、回滚指针 | `backend/app/cms/publishing/__init__.py` |
| 管理端 | **M0 壳已实现**；PR #9（开放中）增加区块协议 v1 与页面编辑器，未合入 main | `web/admin/`、PR #9 |
| 公开站点 | **M0 单页预渲染已实现**；PR #9（开放中）增加六类区块渲染与页面取数，并提供 18 张视觉基线；整站发布仍归 M3 Worker | `web/site/package.json`、`web/site/scripts/prerender.mjs`、PR #9 |
| CI | **PR #7 已落地**：`quality`、`contract`、`web`、`mysql-migrations`、`secret_scan`、`dependency_audit` 并行，`ci-gate` 以 `always()` 汇总阻断；Web job 含 lint/typecheck/test/build/`check:api`，PR #9 合入后自动启用组件覆盖率与 18 张视觉基线 | `.github/workflows/ci.yml`、`docs/ci-gates.md` |
| 部署资产 | **无** Dockerfile、Nginx 配置、部署 workflow、监控/备份配置 | 仓库检索 |

### 1.2 假设清单

| 编号 | 假设 |
| --- | --- |
| D-01 | 生产运行在 Linux 主机上，TLS 终止在 Nginx 或云负载均衡；使用 systemd 还是容器编排尚未决定。 |
| D-02 | 首次上线采用单机拓扑；单机不满足 spec 第 12 章的 99.9% 可用性目标，作为已接受偏差（待产品/运维签收，见 B-05）；MVP 可用性目标见 2.2，可扩展拓扑作为演进方向。 |
| D-03 | 管理端与公开站点使用不同主机名（如 `admin.example.com`、`www.example.com`）。若最终选择同域 `/admin/`，需在 M2 调整 Vite `base` 与 Nginx 路由；当前 `web/admin/src/router.ts` 使用 `import.meta.env.BASE_URL`，已留出该入口。 |
| D-04 | MVP 的发布产物与媒体落本地磁盘，沿用 spec A-05/A-06；CDN 与对象存储供应商未定（spec 第 15 章）。 |
| D-05 | 发布 Worker 与 API 使用同一代码库、以独立进程部署（spec A-06）；Worker 入口和进程管理方式尚未实现，本文命令为方案建议。 |
| D-06 | 异步队列只使用 MySQL 的 `outbox_events`/`job_runs`，不引入 Redis、Celery 或外部消息队列（spec 7.6）。 |
| D-07 | 可观测性后端（Prometheus/Grafana、云日志等）未选型；本文的指标与告警是建议清单，阈值需在 M4 压测后校准。 |
| D-08 | Worker 专用环境变量（`CMS_RELEASES_ROOT` 等）当前不存在；这些名称是方案建议，落地时必须同步 `config.py`、`.env.example`、`DEVELOPMENT.md` 与测试。 |
| D-09 | 部署流水线基于 GitHub Actions；镜像仓库、目标主机与 OIDC/密钥注入方式未定；当前仓库没有 Dockerfile，也没有部署 workflow。 |
| D-10 | 备份采用 MySQL 每日全量 + binlog、媒体与发布目录文件级备份；备份介质、保留周期与工具（mysqldump/XtraBackup）待定，RPO/RTO 目标沿用 spec 第 12 章。 |
| D-11 | 多进程/多实例部署时（包括单机 `uvicorn --workers 2`），限速状态必须放在共享存储（AC-SEC-16）；共享存储选型未定。 |
| D-12 | 当前 `CMS_SECRET_KEY` 是单密钥、没有 key ring；轮换会让现有会话与预览令牌立即失效，必须按维护窗口执行。 |
| D-13 | 机器规格、API 进程数与发布频率未定；性能目标沿用 spec 第 12 章：公开端 p95 ≤ 100 ms、管理端普通接口 p95 ≤ 300 ms、500 页规模发布构建 ≤ 120 s。 |
| D-14 | M0 的 `web/site` 产物是单页演示壳；PR #9（开放中）已提供区块协议 v1、页面编辑器、六类区块与 18 张视觉基线，整站发布仍由 M3 Worker 复用 SSR 渲染生成。生产公开产物归 Worker 管理，CI 不直接写 `current` 指针。 |
| D-15 | 本文出现的 `/srv/cms/...`、`/etc/cms/...`、`cms` 运行用户等路径与账户是建议值，实施时以主机规范为准。 |
| D-16 | `/healthz` 保持为存活探针，不访问数据库；就绪探针 `/readyz` 与指标端点 `/metrics` 尚未实现。新增运行时路径必须先更新 OpenAPI 契约与追踪链，否则契约覆盖检查会失败。 |

### 1.3 目标与非目标

**目标**：给出管理端、FastAPI 后端、MySQL、公开站点 SSG 产物、发布 Worker 的生产拓扑；定义发布、回滚、配置、安全、可观测性与 CI/CD 的落地方案；列出上线前必须关闭的检查项。

**非目标**：本文不实际部署、不提供 IaC、不修改代码、不选定 CDN/对象存储/监控供应商；供应商选择仍以 spec 第 15 章的未决项为准。

### 1.4 M4 上线阻断项（本轮文档 PR 未实施）

以下事项不能只靠上线检查表补偿。未实施清单保留 **B-01（启动硬校验代码）、B-04（DB 授权）、B-05（可用性签收）**；B-03 已由 PR #7 落地，B-02 的 Worker 两阶段激活与 unknown 核对由 M3 PR #24 实施并接受 QA 验证。

| 编号 | 阻断项 | 验收标准 | 责任落点 |
| --- | --- | --- | --- |
| B-01 | 生产数据库默认凭据启动拒绝（AC-SEC-23 第 4 条） | `CMS_ENV=prod` 且 `CMS_DATABASE_URL` 使用默认凭据对（user=`cms` 且 password=`cms`，含完整默认 URL `cms:cms@127.0.0.1:3306/cms`）时，`Settings` 抛错、进程非零退出；pytest 覆盖默认 pair 换主机/库名仍拒绝、仅用户名相同但强密码通过、仅库名相同但不同主机通过、自定义生产 URL 通过、非生产默认 URL 通过 | `backend/app/config.py`、`backend/tests/test_config.py`（本轮未改，实现要求见 4.2） |
| B-02 | 发布激活协议统一与故障注入 | 按 3.1 的“数据库 CAS → 指针同步 → active 确认”实现；`/public/v1/*` 只暴露 `activation_state='active'` 快照；pending/unknown 有修复 SLA 与告警；故障注入覆盖指针同步失败、active 更新失败、租约丢失、并发激活 | M3 Worker 与 M4 公开端 active 过滤均已实施 |
| B-04 | 审计只追加权限 | 按 4.4 的授权模型落地；应用账号对审计表无 UPDATE/DELETE；清理任务独立账号；权限审查与测试留证 | DBA/迁移与安全测试（本轮未改） |
| B-05 | 单机可用性偏差签收 | 产品/运维书面接受 2.2 的 MVP 单机目标，并写入 spec M4 退出条件；未签收不得上线 | 产品/运维（本轮未改） |

**B-03 已落地（PR #7）**：`ci-gate` 汇总 job 已落地，`quality`、`contract`、`web`、`mysql-migrations`、`secret_scan`、`dependency_audit` 任一失败、跳过或取消都会使 `ci-gate` 失败（`docs/ci-gates.md` §3）。

> 注：`docs/README.md` 的 deployment.md 索引行已同步为 B-03 已落地（PR #7），其余阻断项为 B-01/B-02/B-04/B-05。

### 1.5 M5 上线阻断项：公开站点生产构建口径

PR #25 引入 `build:release` 之前，部署文档与 README 的生产构建指引使用 `pnpm build`；而 `web/site` 的默认 `build` 会显式放行演示快照，只有 `build:release` 在缺少 `CMS_SITE_SNAPSHOT` 时 fail-fast。生产构建若继续走 `pnpm build`，会在没有真实快照时仍产出演示站点，绕过这一保护。

| 阻断项 | 现状 | 验收标准 | 责任落点 |
| --- | --- | --- | --- |
| 生产公开站点必须使用 `build:release` | 严格路径已由 PR #25 提供；仓库当前只有 `ci.yml`，没有部署 workflow，部署文档此前仍按默认 `build`（`pnpm --filter @cms/site build`）描述 SSG 构建 | 发布流水线只执行 `pnpm --filter @cms/site build:release`（或 `web/site` 下 `pnpm build:release`）并设置 `CMS_SITE_SNAPSHOT`；未设置时构建非 0 退出，干净工作区下不会生成完整可部署产物，复用工作区时必须先清理 `web/site/dist`；生产构建链中不出现 `CMS_SITE_ALLOW_DEMO_SNAPSHOT=true` | 部署 workflow（M5 新建 `.github/workflows/deploy.yml`）；接入前不得上线 |

## 2. 目标拓扑

### 2.1 组件与职责

| 组件 | 职责 | 单机运行形态 | 可扩展形态 | 状态 |
| --- | --- | --- | --- | --- |
| 入口 Nginx / 负载均衡 | TLS 终止、静态文件、反向代理、安全响应头 | 单机 Nginx | 云 LB + CDN/WAF | 未入库 |
| FastAPI API | 管理端与公开端 API、`/healthz` | uvicorn 进程（systemd） | 多实例无状态 | 骨架已实现 |
| MySQL 8.0+ | 业务数据、`outbox_events`、`job_runs`、审计 | 单实例，仅监听本机/内网 | 托管 HA + 备份/PITR | 基线迁移 |
| 发布 Worker | 领取 outbox、构建/激活/回滚发布快照 | 与 API 同代码库的独立进程 | 多 Worker 租约竞争 | M3 |
| 管理端 | 运营界面 | Nginx 静态目录 | 静态目录 + CDN（HTML 不缓存） | M0 壳 |
| 公开站点 | 访客页面与资源 | Nginx 读取 `current` 快照目录 | 对象存储 + CDN | M0 单页示例；M3 整站 |
| 媒体存储 | 上传图片与 PDF | 本地目录 | 对象存储/媒体域名 | M2 |
| 备份与监控 | 备份、指标、告警、日志汇聚 | 主机外 | 托管服务 | 未实现 |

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
    CUR["/srv/cms/current<br/>符号链接"]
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
2. 访客访问 `https://www.example.com`，Nginx 直接返回 `current` 快照中的静态文件；页面不依赖 API 运行时。`/media/` 映射媒体目录；`/public/v1/*` 也在同一域名下反向代理到 API，作为公开只读投影（可缓存、仅返回已激活快照）。
3. 健康检查访问 `https://admin.example.com/healthz` 或内网 `http://127.0.0.1:8000/healthz`。生产环境的 `/docs` 已由应用关闭，`/openapi.json` 仍存在，需在 Nginx 层限制（见 6.2）。
4. `/public/v1/*` 是当前已激活发布快照的只读投影，供验收、CDN 缓存层或外部 SSG 使用；它不是新批次构建的数据来源（见 3.2）。它与公开站点同域，CSP `connect-src 'self'` 成立；若后续迁到独立 `api.example.com`，必须同步更新 CSP 与 CORS。

**进程**：

| 进程 | 启动方式 | 监听 | 说明 |
| --- | --- | --- | --- |
| Nginx | 系统服务 | `0.0.0.0:80/443` | 仅它对外暴露；应用端口不直接公开。 |
| API | systemd，`uvicorn app.main:app --app-dir backend --host 127.0.0.1 --port 8000 --workers 2` | `127.0.0.1:8000` | `--workers` 数量按 CPU/内存压测调整；每个进程独立连接池。 |
| Worker | systemd，入口由 M3 提供（假设 D-05） | 不监听端口 | 只连接 MySQL 与发布/媒体目录；不与 API 共用进程。 |
| MySQL | 系统服务或容器 | `127.0.0.1:3306` / 私网 | 不对公网开放；`utf8mb4`、UTC、InnoDB。 |

**单机进程注意**：`uvicorn --workers 2` 已经是多进程，不能使用进程内内存保存会话或限流；会话按 data-model 3.3 入库，限流在单机也必须使用共享存储（D-11）。单 systemd 单元重启不是零停机，M4 接受短暂中断；若要求零停机，使用 graceful reload 或双槽位部署。

**目录与权限（建议值，D-15）**：

| 路径 | 权限 | 用途 |
| --- | --- | --- |
| `/srv/cms/releases/<release_id>/` | `cms` 可写；Nginx 只读 | 每次发布的不可变快照，永不原地覆盖。 |
| `/srv/cms/current` | 指向 `releases/<release_id>` 的符号链接 | 线上公开站点根目录。 |
| `/srv/cms/media/` | API/Worker 可写；Nginx 只读 | M2 起上传的图片与 PDF。 |
| `/srv/cms/admin/<build_id>/` | 部署用户可写；Nginx 只读 | 管理端每次构建的版本目录；保留上一版本用于回滚。 |
| `/srv/cms/admin/current` | 指向 `admin/<build_id>` 的符号链接 | 管理端根目录；部署时原子切换。 |
| `/etc/cms/cms.env` | `root:cms 0640` | 生产环境变量，不写入镜像与仓库。 |
| `/var/log/cms/` | `cms` 可写 | 应用与 Worker 日志，交给 logrotate/采集器。 |

**Nginx 路由建议**：

| 主机 / 路径 | 配置要点 |
| --- | --- |
| `www.example.com /` | `root /srv/cms/current`；`try_files $uri $uri/index.html =404`；HTML 短缓存，带哈希静态资源长缓存。 |
| `www.example.com /media/` | `alias /srv/cms/media/`；按扩展名/MIME 返回 Content-Type；PDF 使用 `Content-Disposition: attachment`；无扩展名或未知类型按 `application/octet-stream` 处理（见 6.3）。 |
| `www.example.com /public/v1/` | 反向代理到 API；公开只读、仅返回已激活快照；按 3.3 配置短缓存；与公开站点同源，CSP `connect-src 'self'` 成立。 |
| `admin.example.com /` | `root /srv/cms/admin/current`；SPA 回退 `try_files $uri /index.html`；HTML `Cache-Control: no-store`；部署只切换 `current` 符号链接，不原地覆盖。 |
| `admin.example.com /api/v1/` | 反向代理到 `127.0.0.1:8000`；透传 `X-Request-ID`、`X-CSRF-Token`、`Idempotency-Key`；`client_max_body_size 12m`（略高于应用 multipart 11 MiB，确保应用返回统一 413；Nginx 兜底 413 JSON 见 6.3）。 |
| `admin.example.com /healthz` | 反向代理到 API；也可仅供内网/探针使用。 |
| `admin.example.com /docs`、`/redoc` | 生产环境应用已返回 404，边缘再显式拒绝。 |
| `admin.example.com /openapi.json` | 应用仍暴露；建议 Nginx `deny all` 或仅允许内网/CI。 |

**单机限制与可用性签收**：主机、MySQL 或磁盘任一故障都会中断服务；单机不满足 spec 第 12 章的 99.9% 可用性目标。MVP 不承诺 99.9% SLA，建议目标为月度可用性 ≥ 99.0%（不含计划维护）、RTO ≤ 2 小时、RPO ≤ 15 分钟；该偏差需产品/运维在 M4 上线前书面签收，并写入 spec 的 M4 退出条件（B-05）。正式 99.9% 需要 2.3 的冗余拓扑，或至少托管数据库 + 冗余入口 + 快速恢复演练。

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
| 适用阶段 | M4 首发、中小站点、预算有限 | 有明确 SLA、流量增长或需要独立扩展发布能力 |

**建议**：M4 首次上线按单机落地，但所有接口与 Worker 设计保持“可迁移到对象存储/多实例”的边界（会话入库、租约入库、产物不可变、指针 CAS）；当业务要求 99.9% 可用性或发布构建影响在线延迟时，按 2.3 迁移。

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

> `CMS_SITE_SNAPSHOT` 指向的导出来源尚未在仓库落地：M3 已有 `release_items.snapshot` 与 `snapshot_manifest`，但还没有导出脚本或公开端快照接口。M5 接入部署流水线前必须先确定导出方式（脚本或内部接口），且导出内容只含该批次已发布条目。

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

**性能约束**：spec 第 12 章要求 500 页规模发布构建 ≤ 120 s。Worker 的并发度、模板缓存与磁盘 I/O 需在 M4 压测中验证；单机部署时构建会与 API 争抢 CPU/磁盘，建议限制 Worker 并发、使用 `nice`/cgroup，并把发布安排在低峰期。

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
| 管理 API | `no-store` | spec 10.1 要求；M4 上线前验证实现。 |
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
- **租约与超时**：M3 默认租约 240 s，为 500 页构建 120 s SLA 的两倍；超过 240 s 的异常构建由过期恢复逻辑接管并重跑，续租心跳在 M4 根据实际构建分布评估。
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
| `CMS_PUBLIC_PREFIX` | `/public/v1` | 公开端前缀；公开端尚未实现，该字段未接线 | 已实现字段，未接线 |
| `CMS_SITE_ID` | `00000000-0000-4000-8000-000000000001` | 单站点上下文（spec A-01）；认证/内容/媒体服务按该 ID 过滤，生产应显式设置稳定值 | 已实现 |
| `CMS_DATABASE_URL` | `mysql+pymysql://cms:cms@127.0.0.1:3306/cms` | SQLAlchemy 连接串；生产必须替换默认凭据 | 已实现 |
| `CMS_SECRET_KEY` | 进程内随机生成 | 会话与预览令牌签名；生产必须显式设置且 ≥ 32 字符 | 已实现 |
| `CMS_SESSION_COOKIE_NAME` | `cms_session` | 会话 Cookie 名 | 已实现 |
| `CMS_SESSION_TTL_SECONDS` | `28800` | 会话有效期（8 小时） | 已实现 |
| `CMS_COOKIE_SECURE` | `false` | 生产必须为 `true`，否则拒绝启动 | 已实现 |
| `CMS_COOKIE_HTTPONLY` | `true` | 生产必须保持 `true` | 已实现 |
| `CMS_COOKIE_SAMESITE` | `lax` | `lax` / `strict` / `none`；`none` 必须配合 Secure | 已实现 |
| `CMS_PREVIEW_TOKEN_TTL_SECONDS` | `1800` | 预览令牌有效期（30 分钟） | 已实现 |
| `CMS_UPLOAD_MAX_BYTES` | `10485760` | 单文件上传上限（10 MiB）；multipart 请求体上限为该项 + `CMS_MULTIPART_OVERHEAD_BYTES`（默认 11 MiB） | 已实现 |
| `CMS_JSON_MAX_BYTES` | `1048576` | 非 multipart 的 `/api/v1` JSON 请求体上限（1 MiB），由 `RequestBodyLimitMiddleware` 在解析前执行 | 已实现 |
| `CMS_MULTIPART_OVERHEAD_BYTES` | `1048576` | multipart 头部/边界预留（1 MiB），与应用上传上限相加得到 11 MiB 请求体上限 | 已实现 |
| `CMS_MEDIA_ROOT` | `media` | 本地媒体目录；生产应使用绝对路径（如 `/srv/cms/media`）并授予运行用户读写权限 | 已实现 |
| `CMS_MEDIA_BASE_URL` | `http://localhost/media` | 媒体公开 URL 前缀；生产必须为 `https://`，否则拒绝启动 | 已实现 |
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
| 生产 CORS 来源未强制 HTTPS | 误配 HTTP 来源会削弱 Cookie 保护 | 检查表核对所有来源为 `https://`；M4 前补启动校验 |
| 登录 IP/全局限速使用进程内滑动窗口（账号级使用 `login_throttles` 表） | 单机多 worker 或多实例会分片，实际限速被放大；AC-SEC-16 要求共享 | D-11：M4 前切共享限流存储；当前单 worker 部署或接受近似限速 |

**B-01 实现要求（AC-SEC-23 第 4 条，本轮未实施）**：

- 在 `Settings` 的 `model_validator(mode="after")` 中增加生产数据库凭据校验：`env == "prod"` 时，若解析后的 user == `cms` 且 password == `cms`（或完整 URL 等于默认值 `cms:cms@127.0.0.1:3306/cms`），抛出 `ValueError`，进程拒绝启动；不要求 host/database 也匹配，避免用 `localhost` 或其他库名绕过；与现有 `CMS_SECRET_KEY`、Cookie 校验保持同样的 fail-closed 行为。
- 校验应基于解析后的 SQLAlchemy URL，而不是字符串前缀匹配，避免大小写、URL 编码或附加参数绕过；只拦截“默认凭据组合”，不要误伤测试库 `cms_test` 或自定义强密码。
- 补 pytest：默认 pair 换 `localhost`/其他库名仍拒绝、仅用户名相同但强密码通过、仅库名相同但不同主机通过、自定义生产 URL 通过、非生产默认 URL 通过；断言异常信息不包含密码。
- 上线检查表保留为第二道防线；M4 验收以“生产默认凭据对启动失败”的实测记录为准。本 PR 仅记录要求，代码实现属于后续 M4 前置任务（B-01）。

### 4.3 Worker / 部署建议变量（未实现）

以下变量**当前代码不存在**，仅用于 Worker 落地时统一配置；实施时必须同步 `config.py`、`.env.example`、`DEVELOPMENT.md`、测试与部署模板。`CMS_SITE_ID` 与 `CMS_MEDIA_ROOT` 已在 4.1 实现，不在此表重复。

| 变量 | 建议默认值 | 用途 |
| --- | --- | --- |
| `CMS_RELEASES_ROOT` | `/srv/cms/releases` | 不可变发布目录根。 |
| `CMS_CURRENT_POINTER` | `/srv/cms/current` | 线上快照符号链接/指针。 |
| `CMS_WORKER_ID` | 主机名 + PID | 写入 `job_runs.lease_owner`，便于定位执行者。 |
| `CMS_RELEASE_LEASE_SECONDS` | `240` | Worker 租约时长，至少为 120 s 构建 SLA 的两倍；超时后由恢复任务接管。 |
| `CMS_WORKER_POLL_INTERVAL_SECONDS` | `5` | 无任务时的轮询间隔。 |
| `CMS_WORKER_CONCURRENCY` | `1` | 单 Worker 并行构建数；按 CPU/磁盘压测调整。 |
| `CMS_RELEASE_RETENTION` | `20` | 保留的成功批次数量；当前批次与回滚目标优先。 |
| `CMS_BUILD_TIMEOUT_SECONDS` | 按 500 页 120 s 目标留足余量 | 超时把批次标为失败，避免无限占用租约。 |
| `CMS_OUTBOX_MAX_ATTEMPTS` | `5` | outbox/job 自动重试上限；超限进入死信并告警。 |
| `CMS_OUTBOX_BACKOFF_SECONDS` | `30,120,600,1800,7200` | 退避序列（秒），带抖动；与 3.5 的重试策略一致。 |
| `CMS_ACTIVATION_PENDING_SLA_SECONDS` | `300` | `activation_state='pending'` 超过该时长告警并升级人工。 |

公开读取限流与 5 秒缓存是进程内实现。生产若运行多个 API worker，M5 安全验收前必须切换到 Redis/数据库共享限流与缓存，或在网关/CDN 实施等价边缘限流；只有 API 位于可信反向代理之后时才设置 `CMS_TRUST_PROXY_HEADERS=true`，由代理覆盖客户端伪造的 `X-Forwarded-For`。预览访问审计同样列为 M5 必修。

### 4.4 密钥管理

1. **来源**：生产密钥放在 systemd `EnvironmentFile`（`/etc/cms/cms.env`，`root:cms 0640`）、容器 secret 或云密钥管理服务；不要写进镜像、仓库、CI 日志或发布产物。
2. **CI**：GitHub Actions 使用 Environment secrets 或 OIDC 换取短期凭据（D-09）；PR 工作流不接触部署密钥，fork PR 不得获得 secrets。
3. **数据库账户**：建议分离 `cms_app`（业务 DML + 审计 INSERT/SELECT）、`cms_migrate`（DDL/迁移）、`cms_backup`（备份读取）、`cms_audit_cleanup`（仅按保留窗口删除审计）四个账户，最小权限；应用账户不持有 `GRANT`/`DROP` 权限。
4. **轮换**：`CMS_SECRET_KEY` 当前是单密钥（D-12），轮换会使现有会话与预览令牌立即失效，需要维护窗口并提前通知；数据库密码轮换与部署流水线联动，避免应用重启后连不上。
5. **仓库卫生**：`.gitignore` 已忽略 `.env`、`.env.*`（保留 `.env.example`）、`*.pem`、`*.key`；Gitleaks 全历史扫描已由 PR #7 落地为 `ci-gate` required 项，发现泄漏立即轮换并审计。
6. **日志与错误**：统一错误处理只输出白名单 `details`；日志不得记录密码、会话/CSRF/预览令牌、完整请求体或富文本正文。

**审计只追加的授权模型（B-04，当前未实施）**：

- `audit_logs` 对 `cms_app` 只授予 `SELECT`、`INSERT`；显式 `REVOKE UPDATE, DELETE`，应用代码不得提供修改/删除审计的入口。
- 保留清理使用独立 `cms_audit_cleanup`，只允许按窗口删除（例如受控存储过程 `DELETE FROM audit_logs WHERE occurred_at < UTC_TIMESTAMP() - INTERVAL 180 DAY`），不允许 `UPDATE`，也不授予业务表权限。
- `cms_migrate`/DBA 仅在迁移或破窗时使用 DDL，破窗操作必须有变更记录并写入审计。
- 验证证据：以 `cms_app` 执行 `UPDATE/DELETE audit_logs` 必须报权限错误；`SHOW GRANTS` 审查留档；清理任务在隔离库验证只删除过期行；备份中审计日志不可被应用账号覆盖。审计“不可篡改”由数据库权限 + 只追加测试 + 离机备份共同证明，不能只在文档中声明。

```sql
-- 示例，库名/主机按实际环境替换
GRANT SELECT, INSERT ON cms.audit_logs TO 'cms_app'@'%';
REVOKE UPDATE, DELETE ON cms.audit_logs FROM 'cms_app'@'%';
GRANT EXECUTE ON PROCEDURE cms.prune_audit_logs TO 'cms_audit_cleanup'@'%';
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
CMS_LOG_LEVEL=INFO
```

- `CMS_ALLOWED_ORIGINS` 只在管理端与 API 不同源时配置；同源部署可留空。绝不允许 `*`。
- `CMS_SESSION_TTL_SECONDS=28800` 与 `CMS_PREVIEW_TOKEN_TTL_SECONDS=1800` 是默认值；如需调整，同步安全评审。
- `CMS_UPLOAD_MAX_BYTES` 保持 10 MiB，应用 multipart 请求体上限为 11 MiB（上传上限 + overhead）；Nginx `client_max_body_size` 设为 12m，让应用先返回统一 413；超过 Nginx 上限的请求由 `error_page 413` 返回同样的 JSON 结构（见 6.3）。
- 生产环境由 Nginx/LB 强制 HTTPS；应用本身不监听公网。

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
| `client_ip` / `user_agent` | 安全审计需要；按隐私策略保留。 |

**要求**：

- 不记录密码、密码哈希、会话令牌、CSRF 令牌、预览令牌、完整上传内容与完整请求体。
- 审计日志覆盖登录成功/失败、权限拒绝、内容状态迁移、发布/下线/回滚、媒体删除，保留 180 天（spec 9.5 / AC-SEC-17/18）。
- Nginx access log 记录 `$request_id`、状态码、上游耗时；应用日志与 Nginx 日志通过 `request_id` 关联。
- 日志轮转与保留由 logrotate 或采集器负责；磁盘告警见 5.4。
- Worker 失败日志记录脱敏摘要与产物哈希，不输出数据库连接串或完整堆栈到用户可见响应。

### 5.3 指标

当前没有指标采集。M4 建议至少覆盖以下指标（命名可随选型调整）：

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

阈值是初始建议，必须在 M4 压测与灰度期间校准；告警必须能定位到具体 release_id/request_id，避免只报“服务异常”。

## 6. 安全

### 6.1 TLS 与网络边界

- 公网只开放 `80/443`；`80` 永久重定向到 `443`；SSH 限制来源并使用密钥登录。
- TLS 1.2/1.3，禁用弱套件；证书用 ACME/托管证书自动续期；到期告警见 5.4。
- HSTS 在所有子域确认 HTTPS 后启用，`max-age=31536000; includeSubDomains`；是否 `preload` 需单独评审（提交后难以撤回）。
- API 只监听 `127.0.0.1` 或私网；MySQL 不对公网开放；管理端与 Worker 的出站访问按最小权限限制。
- 单机部署时数据库与发布目录在同一主机，仍要通过 Unix 用户权限隔离：Nginx 只读静态目录，API/Worker 以独立低权限用户运行。

### 6.2 安全响应头与 CSP

按 AC-SEC-19，管理端、公开站点与 API 响应统一注入；静态站点由 Nginx 配置，应用响应由 Nginx 统一补齐（避免各路由遗漏）。

```nginx
# 示例值，按实际域名替换；CSP 先 Report-Only 收集，再切强制
add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;
add_header X-Content-Type-Options "nosniff" always;
add_header Referrer-Policy "strict-origin-when-cross-origin" always;
add_header Permissions-Policy "camera=(), microphone=(), geolocation=()" always;
add_header Content-Security-Policy "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' https://media.example.com; font-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'" always;
```

要点：

- `script-src` 不包含 `unsafe-inline`（首版禁止自定义 HTML/JS）；Vite 生产构建的脚本均为外部文件。若引入内联脚本，必须先做 CSP 评审。
- `style-src` 的 `unsafe-inline` 仅用于兼容组件内联样式；若构建产物可去除内联样式，应收紧为 `'self'`。
- `img-src` 只允许当前站点与媒体域。**内容图片白名单决策**：MVP 将富文本/区块图片限制为站内媒体路径与媒体域 `https://media.example.com`，与 AC-SEC-19 保持一致；spec 9.3 与 M2 `safeImageSrc` 需同步收紧，禁止任意 `https://` 外链图片。若业务必须允许外部图片，改为维护显式图片域名清单并同步修改 CSP 与保存校验；不得用 `https:` 通配放开。该对齐为**跨轨跟踪项**（spec 9.3 / M2 `safeImageSrc`），不阻塞本文档合并；文档按目标状态描述，由规格/M2 轨同步。
- `connect-src` 按最终 API 域名生成：本方案公开站点与 `/public/v1/*` 同域、管理端与 `/api/v1/*` 同域，因此 `'self'` 成立；若 API 迁到独立 `api.example.com`，必须把该域加入 `connect-src` 并同步 CORS。
- `frame-ancestors 'none'` 防止点击劫持；`base-uri`、`form-action`、`object-src` 收紧默认行为。
- CSP 先以 `Content-Security-Policy-Report-Only` 短窗口收集违规，确认无阻断后再切强制；报告端点不要记录敏感信息。
- 管理端与公开站点都必须配置；CDN 回源与边缘响应头需一致，避免 CDN 覆盖或剥离安全头。
- **Nginx `add_header` 继承陷阱**：任一 `location` 内再次使用 `add_header` 后，server 级响应头不会自动继承，`/media/` 等 location 可能丢失 HSTS/CSP/Referrer-Policy。应把安全头放入 `include` 片段，在每个 `location` 重复 include（或使用支持 `add_header_inherit` 的新版 Nginx，并确认版本），上线时用 `curl -I` 对 `/`、`/media/<file>`、`/api/v1/healthz`、`/public/v1/site` 逐项验证。

### 6.3 管理面、媒体与缓存

- **管理面收敛**：生产 `/docs`、`/redoc` 已关闭；`/openapi.json` 仍需在边缘拒绝公网访问（6.2）。管理端建议独立域名 + VPN/IP 白名单；管理端 `index.html` 返回 `no-store`，带哈希的资源可长缓存。
- **管理 API 缓存**：spec 10.1 要求管理端响应 `Cache-Control: no-store`；当前 main 尚未实现该响应头，M4 上线前必须补齐并纳入检查。
- **媒体**：只允许 JPEG/PNG/WebP/GIF/PDF；响应带 `X-Content-Type-Options: nosniff`；PDF 使用 `Content-Disposition: attachment`；禁止 SVG/HTML；存储键随机，原始文件名仅展示。媒体独立域名未定（D-04/AC-SEC 假设），同域部署时继续禁止 SVG 并保留上述响应头。
- **媒体 MIME / PDF 处置（M1 已实现扩展名，部署侧配置）**：M1 媒体服务按 magic number 检测并生成受控扩展名（`.jpg/.png/.webp/.gif/.pdf`）；Nginx `types` 按扩展名返回 Content-Type，`default_type application/octet-stream`；`location ~* \.pdf$` 追加 `Content-Disposition: attachment`，图片内联。若改为无扩展名 key，媒体必须由应用/独立媒体服务按数据库 MIME 返回，不能依赖 Nginx 猜测。部署 smoke 覆盖：图片浏览器渲染、PDF 触发下载、未知扩展名返回 `application/octet-stream`。
- **上传限制与 413**：应用 `CMS_UPLOAD_MAX_BYTES=10 MiB`，multipart 请求体上限 11 MiB（含 1 MiB overhead），由 `RequestBodyLimitMiddleware` 在解析前执行；Nginx `client_max_body_size 12m`，略高于应用上限，让请求先进入应用并返回统一 `PAYLOAD_TOO_LARGE` JSON。超过 12 MiB 的请求由 Nginx `error_page 413` 返回同样结构（`code=PAYLOAD_TOO_LARGE`、`request_id=$request_id`），不得返回 Nginx 默认 HTML。smoke 覆盖：≤10 MiB 文件成功、文件超 10 MiB 应用 413、multipart 请求体超 11 MiB 应用 413、>12 MiB Nginx 413，格式一致。应用侧已按 magic number 与尺寸校验（M1，PR #8）。
- **Cookie / CORS / CSRF**：生产 Cookie `Secure + HttpOnly + SameSite=Lax`；CORS 只允许显式来源且禁止 `*`；管理端写请求必须携带 `X-CSRF-Token`（M1 实现）。
- **预览**：预览令牌 HMAC 签名、短 TTL、`noindex`、不进 sitemap（M3）；预览域名/路径不要被 CDN 缓存。
- **错误响应**：统一错误结构已实现白名单 `details`；500 不返回堆栈、SQL 或内部路径。

### 6.4 备份与恢复演练

| 对象 | 方式 | 频率 / 保留 | 目标 |
| --- | --- | --- | --- |
| MySQL | 每日全量（mysqldump `--single-transaction` 或 XtraBackup）+ binlog 归档（间隔 ≤ 1 分钟） | 全量保留按周/月策略（D-10）；binlog 覆盖 RPO 窗口并离机/异地保存 | RPO ≤ 15 分钟，RTO ≤ 2 小时（spec 12） |
| 发布产物 | 文件系统快照/rsync 或对象存储版本 | 与发布保留策略一致；当前与回滚目标优先 | 回滚可用；校验 sha256 |
| 媒体 | 文件系统快照/rsync 或对象存储版本 | 按业务保留 | 与数据库引用一致 |
| 配置与密钥 | 加密备份或密钥管理服务导出 | 变更后备份；严格访问控制 | 可恢复但不得泄漏 |
| 审计日志 | 数据库备份 + 日志归档 | 180 天（spec 9.5） | 可查询、不可篡改 |

**恢复演练步骤（M4 上线门禁）**：

1. 在隔离环境准备空 MySQL 8.0 实例与恢复目录，禁止连接生产。
2. 恢复最近一次全量备份，按时间点重放 binlog，记录实际 RPO。
3. 恢复发布目录与媒体目录；校验 `release_artifacts.sha256` 与文件一致。
4. 启动 API 与 Worker（关闭对外流量），执行 `alembic current`、`/healthz`、数据库只读检查。
5. 核对 `publish_slots.current_release_id` 与文件系统/对象存储 `current` 指针；对 `activation_state=unknown` 执行核对。
6. 在隔离环境执行一次发布与回滚 smoke（使用测试站点），确认产物与指针切换正常。
7. 记录实际 RTO、失败点与修复项；更新备份脚本与检查表。
8. 演练证据（时间、备份标识、恢复耗时、校验结果）归档；未通过不得上线。

**binlog 归档约束**：归档间隔必须 ≤ 1 分钟并持续传输到离机/异地存储；监控最近成功归档时间与传输失败，归档停滞超过 5 分钟告警。若归档间隔 > 15 分钟，RPO ≤ 15 分钟的目标不成立，必须调整目标或改进链路。恢复演练记录实际重放到的 binlog 位点。

**其他要求**：备份加密、异地保存、访问审计；恢复环境使用独立凭据；定期抽样恢复单个表/单个发布目录，避免“备份从未验证”。审计日志的只追加权限与清理任务按 4.4/B-04 验证。M4 发布门禁（spec 11.8）要求完成备份/恢复演练、性能预算、安全响应头与依赖审计；P1 安全项在 M5 安全验收前统一关闭并归档。

### 6.5 安全验收时点与已落地门禁

- **P1 关闭时点**：已确认统一为 **M5 安全验收前**（`docs/ci-gates.md` 2.4 明确 P0/P1 在 M5 全部有执行证据并关闭；根 README 里程碑与 `docs/README.md` 的 ci-gates 行已定义 M5 为门禁补齐与安全验收）。本文与 `docs/security-ac.md`、`docs/README.md` 已统一按 M5 口径描述。
- **PR #7 已落地（M4 前）**：Gitleaks 全历史密钥扫描、pip-audit 2.9.0 + OSV 依赖审计、Web 门禁（lint/typecheck/test/build/`check:api`；覆盖率/视觉在 PR #9 合入后自动启用）、MySQL 8.4 迁移往返与 `ci-gate` 汇总（`main` @ `0f10ed4`）。这些是 M4 部署前已生效的 CI 门禁。
- **CSP/安全响应头**：当前 main（PR #7 合入后）的 `docs/ci-gates.md` 已定义主干/夜间公开站点安全响应头检查；本方案 6.2/6.3 给出具体部署配置，M4 上线 smoke 用 `curl -I` 实测，M5 归档证据。核对 PR #7 的改动仅含 `.github/workflows/ci.yml`、`README.md`、`docs/ci-gates.md`，没有新增后端响应头中间件；PR #7 未实现运行时 CSP 响应头，属 M4 实施项，运行时下发由部署层（Nginx/CDN）实现。
- **依赖扫描**：Gitleaks 与 pip-audit/OSV 已在 `ci-gate` 的 required 集合中；M2 起如需前端依赖审计，按 7.5 扩展点加入 npm/pnpm audit。

## 7. CI/CD

### 7.1 现有 CI

`.github/workflows/ci.yml` 在 PR 与 `push main` 时触发；PR #7（merge `0f10ed4`）已把 PR 级门禁扩展为 6 个并行 job + 1 个汇总 job。`permissions` 为 `contents: read`、`pull-requests: read`，Action 固定到 commit SHA，`concurrency` 对同一 ref 取消进行中的运行。

| Job | 内容 | 说明 |
| --- | --- | --- |
| `quality` | Python 3.11 → `pip install -e ".[dev]"` → ruff lint/format → mypy → pytest（`coverage.json` + JUnit）→ `check_coverage.py` | 后端行/分支覆盖率各 ≥ 80%。 |
| `contract` | 安装依赖 → pytest 生成 JUnit → `check_contract.py` → `check_traceability.py` | 契约覆盖、锁文件逐字节一致、追踪链与 JUnit 对账。 |
| `web` | `working-directory: web`；checkout `fetch-depth: 0`；pnpm 10.29.2 + Node 22.22.1；`pnpm install --frozen-lockfile` → `lint` → `typecheck` → `test` → 条件执行 `test:coverage`/`coverage:changed` → `build` → 条件执行 `test:visual` → `check:api` | 15 分钟超时。覆盖率/视觉步骤仅在 `web/package.json` 存在对应脚本时执行；main 当前（PR #9 未合入）打印 `::notice`，PR #9 合入后自动成为硬门禁。 |
| `mysql-migrations` | MySQL 8.4 service；校验单一 head；`upgrade head → downgrade base → upgrade head → alembic check` | PR #7 落地，迁移往返与 schema 漂移检查已在 PR 级执行。 |
| `secret_scan` | Gitleaks 全历史密钥扫描 | PR #7 落地，失败即阻断。 |
| `dependency_audit` | pip-audit 2.9.0 + OSV | PR #7 落地，发现已知漏洞即阻断。 |
| `ci-gate` | `if: always()`，`needs` 上述全部 job；任一结果不是 `success` 即失败 | PR #7 落地（B-03 已落地）。 |

**PR #9 事实（核对时 head `e590abda`，开放中、未合入 main；head 会随 PR 更新）**：只改 `web/**`，未改 CI workflow；提供区块协议 v1、页面编辑器、六类内置区块，以及 18 张视觉基线（导航、Hero、富文本、图片、列表、页脚 × 375/768/1440）。视觉基线由 Playwright 1.65.2 自带 Chromium 159.0.8154.6 生成，站点内置 Noto Sans SC 子集字体；合入后现有 `web` job 的 `test:visual` 分支会自动执行。`test:coverage`/`coverage:changed` 脚本也在 PR #9 中，合入后 `web` job 自动启用组件覆盖率门禁。

当前 CI 仍**没有**部署 job、Dockerfile 或镜像构建；部署 workflow 按 7.2 扩展。B-03 已落地（PR #7），不再列为未实施阻断项。

**公开站点构建口径**：`web` job 执行的 `pnpm build` 会进入 `@cms/site` 的默认 `build`，显式设置 `CMS_SITE_ALLOW_DEMO_SNAPSHOT=true` 并使用演示快照，只证明代码可构建，**不是生产产物**。CI 不产出公开站点发布版本；生产构建必须在部署 workflow 中通过 `build:release` + `CMS_SITE_SNAPSHOT` 完成（见 7.2 的 M5 接入点）。


### 7.2 部署流水线建议

| 阶段 | 触发 | 内容 | 门禁 / 证据 |
| --- | --- | --- | --- |
| PR 门禁 | 每个 PR | 现有 `quality`、`contract`、`web`、`mysql-migrations`、`secret_scan`、`dependency_audit`，由 `ci-gate` 汇总；PR #9 合入后 `web` job 自动启用组件覆盖率与 18 张视觉基线 | 全绿才可合并；保留 CI run URL |
| 主干部署构建 | `push main` | 重复 PR 门禁；构建不可变镜像/后端包、管理端 `dist`、公开站点 `dist`（`pnpm --filter @cms/site build:release` + 目标批次 `CMS_SITE_SNAPSHOT`）；生成 SBOM 与校验和 | 缺少 `CMS_SITE_SNAPSHOT` 时构建失败并阻断；产物绑定 commit SHA 与发布批次；不重建 |
| Staging 部署 | main 合并后自动 | 备份/快照 → 迁移 → 部署 API/Worker → 部署管理端 → smoke | smoke 通过；保留日志与产物摘要 |
| 生产部署 | 手动审批 + GitHub Environment | 备份校验 → 迁移 → 滚动 API → Worker → 管理端 → CDN 刷新/静态切换 | 审批记录、迁移日志、smoke 结果 |
| 事后观察 | 部署后 30 分钟 | 5xx、p95、发布队列、Worker 心跳、证书/磁盘 | 异常触发回滚；记录观察结论 |
| Nightly | 每日 | 全量测试、MySQL 迁移往返、依赖/密钥扫描、核心 E2E、备份抽样恢复（M4） | 红灯必须定位，不得静默覆盖 |

**构建一次、多环境部署**：镜像/包以 commit SHA 或内容摘要命名，staging 与 production 使用同一产物，不在部署环境重新构建，避免“测试的产物不是上线的产物”。

**公开站点生产构建门禁（M5 上线阻断项）**：

- **接入点**：新建 `.github/workflows/deploy.yml`（仓库当前只有 `.github/workflows/ci.yml`，没有部署 workflow），在部署 job 的公开站点构建步骤执行；不要在现有 `ci.yml` 的 `web` job 上追加发布构建。
- **命令**：`working-directory: web`，执行 `pnpm --filter @cms/site build:release`（等价于 `web/site` 下的 `pnpm build:release`）。不得执行 `pnpm build`，也不得设置 `CMS_SITE_ALLOW_DEMO_SNAPSHOT=true`。
- **变量**：`CMS_SITE_SNAPSHOT` 必需，指向本次发布批次导出的快照文件（由 M3 `release_items.snapshot` 打包而成，只含已发布内容；导出脚本或内部接口尚未在仓库落地，属 M5 接入前置）；`CMS_SITE_BASE_URL` 使用正式站点 `https://` 域名；`CMS_PUBLIC_API_BASE_URL` 可选，仅在公开端 API 可用时设置，且不能替代 `CMS_SITE_SNAPSHOT`。
- **门禁**：命令非 0 退出即视为部署失败——`CMS_SITE_SNAPSHOT` 缺失或不可读时，`vite.config.ts` 在加载配置阶段即失败（尚未进入客户端构建）；快照 JSON 非法或结构校验失败则在 prerender 阶段失败；Vite 客户端/SSR 构建错误则在构建阶段失败。失败不会清理已有 `dist`：干净工作区下不会生成完整可部署产物，复用工作区时必须在构建前执行 `rm -rf site/dist`（`working-directory: web`），失败后不得上传 `dist`。`ci-gate` 必须为成功，`workflow_run` 只接受 main 上成功的 CI run。生产构建成功后才能上传静态产物并切换 `current` 指针。
- **阻断**：部署 workflow 未接入 `build:release` 或仍使用演示快照时，M5 不得上线；上线检查表保留对应核对项（第 8 节）。

**部署 workflow 的衔接方式**：

- 不建议把 `deploy` job 直接加进现有 `ci.yml`：其 `concurrency.cancel-in-progress: true` 会在新 push 时取消进行中的运行，可能中断部署。应新建 `.github/workflows/deploy.yml`，使用独立的 `concurrency`（`cancel-in-progress: false`），并以 `workflow_run`（仅 `main` 且 CI 成功）或版本 tag 触发。
- 部署 job 使用 `environment: production` 的审批与 secrets；`permissions` 仅增加部署所需权限（如 OIDC 的 `id-token: write`），其余保持 `contents: read`。PR 工作流不接触部署密钥。
- `workflow_run` 只处理默认分支上的成功运行；不要让 fork PR 或不可信代码进入带 secrets 的部署 job。

示例骨架（方案建议，不是现有文件）：

```yaml
name: deploy
on:
  workflow_run:
    workflows: [ci]
    types: [completed]
    branches: [main]
  workflow_dispatch:
permissions:
  contents: read
  id-token: write
concurrency:
  group: deploy-production
  cancel-in-progress: false
jobs:
  deploy:
    if: github.event_name == 'workflow_dispatch' || github.event.workflow_run.conclusion == 'success'
    environment: production
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@<pinned-sha>
        with:
          # 必须检出 CI 实际验证的 commit；workflow_run 默认检出默认分支，不能直接使用
          ref: ${{ github.event.workflow_run.head_sha || github.sha }}
      # 校验 checkout 的 SHA 与 workflow_run.head_sha 一致
      - name: Set up pnpm
        uses: pnpm/action-setup@<pinned-sha>
        with:
          version: 10.29.2
      - name: Set up Node.js
        uses: actions/setup-node@<pinned-sha>
        with:
          node-version: 22.22.1
          cache: pnpm
          cache-dependency-path: web/pnpm-lock.yaml
      - name: Build public site from release snapshot
        working-directory: web
        env:
          # 路径为示例：由发布批次导出/下载的 release-snapshot.json；缺失或不可读时本步骤失败
          CMS_SITE_SNAPSHOT: ${{ github.workspace }}/release-snapshot.json
          CMS_SITE_BASE_URL: https://www.example.com
          # 禁止设置 CMS_SITE_ALLOW_DEMO_SNAPSHOT
        run: |
          rm -rf site/dist
          pnpm install --frozen-lockfile
          pnpm --filter @cms/site build:release
      # 备份校验 → 迁移 → 部署 API/Worker → 管理端 → smoke
```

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
| 前端门禁 | **已落地（PR #7）**；覆盖率/视觉待 PR #9 合入 | `web` job 执行 frozen install、lint、typecheck、test、build、`check:api`；PR #9 提供 `test:coverage`/`coverage:changed` 与 18 张视觉基线后自动启用。 |
| 安全扫描 | **已落地（PR #7）**；前端审计待 M2 | Gitleaks 全历史扫描与 pip-audit/OSV 已进入 `ci-gate` required 集合；M2 起 npm/pnpm audit（AC-SEC-21）。 |
| 发布链路 E2E | M3 | 登录 → 创建内容 → 审核 → 发布 → 公开读取 → 回滚；产物 checksum 与 HTTP 断言。 |
| 视觉回归 | **PR #9 已提供（开放中）**；M3 扩展 | PR #9 提供六类区块 × 375/768/1440 共 18 张基线（Playwright 1.65.2 + Chromium 159.0.8154.6、内置 Noto Sans SC）；合入后 `web` job 自动执行。 |
| 部署 workflow | M4 | 独立 `deploy.yml`，环境审批、OIDC、迁移、smoke。 |
| 公开站点生产构建门禁 | M5 | `deploy.yml` 的公开站点步骤接入 `pnpm --filter @cms/site build:release` + `CMS_SITE_SNAPSHOT`；缺少快照必须失败，未接入不得上线。 |
| 备份恢复演练 | M4 | 定时/发布前执行，记录 RPO/RTO 证据。 |
| 汇总 required check | **已落地（PR #7）** | `ci-gate` 以 `always()` 汇总全部 required job，任何 skip/cancel/缺失都判失败（ci-gates 第 3 节）。 |

## 8. 上线检查清单

**配置与访问**

- [ ] `CMS_ENV=prod`，`CMS_SECRET_KEY` 由密钥管理注入且 ≥ 32 字符。
- [ ] `CMS_DATABASE_URL` 非 `.env.example` 默认凭据对（user/password 不得同时为 `cms`），使用最小权限账户；以 `CMS_ENV=prod` + 默认 pair 启动必须失败（B-01 实测）。
- [ ] `CMS_COOKIE_SECURE=true`、`CMS_COOKIE_HTTPONLY=true`、`CMS_COOKIE_SAMESITE=lax`。
- [ ] `CMS_ALLOWED_ORIGINS` 仅包含显式 HTTPS 来源，不含 `*`。
- [ ] `/docs` 返回 404；`/openapi.json` 仅内网/CI 可访问。
- [ ] TLS 证书有效，80 重定向 443；用 `curl -I` 验证 `/`、`/media/<file>`、`/api/v1/healthz`、`/public/v1/site` 均带 HSTS/CSP/Referrer-Policy/nosniff（含 `add_header` 继承陷阱）。

**拓扑与发布**

- [ ] API 仅监听本机/私网；MySQL 不对公网开放；Nginx 静态目录只读。
- [ ] `releases`、`media`、`admin/<build_id>`、`admin/current`、`current` 目录权限与磁盘容量满足保留策略；管理端回滚保留上一版本。
- [ ] 发布 Worker 与 API 同版本，租约/重试/死信/优雅退出配置完成。
- [ ] 发布 smoke：创建批次 → 构建 → 激活 → 公开页面/sitemap/robots 正确。
- [ ] 回滚 smoke：回滚到上一个成功批次，线上与目标快照一致，幂等键防重复。
- [ ] 失败演练：构建失败/租约丢失/指针同步失败/active 更新失败不产生混合或损坏内容，公开 API 保持旧 active，失败批次可重试；`pending/unknown` 修复 SLA 已验证（B-02）。

**可观测与安全**

- [ ] `/healthz` 存活探针接入；数据库/Worker/公开站点有独立检查。
- [ ] 日志含 `request_id`，敏感字段已脱敏，审计保留 180 天；应用账号对 `audit_logs` 无 UPDATE/DELETE，清理任务独立账号（B-04）。
- [ ] 5xx、延迟、发布失败、队列积压、Worker 心跳、磁盘、备份、证书告警已配置。
- [ ] 备份任务成功，binlog 归档间隔 ≤ 1 分钟且离机保存；完成一次隔离环境恢复演练并记录 RPO/RTO。
- [ ] 依赖/密钥扫描通过（PR #7 已落地）；无高危漏洞与泄漏密钥。
- [ ] P1 安全项按 M5 关闭口径归档：CSP/安全响应头 M4 实测证据、依赖扫描 CI 结果、审计授权与可用性签收记录可追溯。
- [ ] 管理端 `Cache-Control: no-store`；公开 HTML 短缓存、哈希资源长缓存；上传 413 与媒体 MIME/PDF smoke 通过。

**CI/CD**

- [ ] PR required checks 全绿，分支保护生效；`ci-gate` 已覆盖 skip/cancel/缺失（PR #7），Web 覆盖率/18 张视觉基线在 PR #9 合入后生效。
- [ ] 部署 workflow 仅 main/手动触发，环境审批与 secrets 隔离；checkout 钉住 CI 验证的 `workflow_run.head_sha`。
- [ ] 公开站点生产构建只走 `build:release`：`CMS_SITE_SNAPSHOT` 指向目标发布批次，缺失时命令非 0 退出；构建前已清理 `web/site/dist` 或使用干净工作区（失败构建不会自动清理旧产物）；构建日志与流程中没有 `CMS_SITE_ALLOW_DEMO_SNAPSHOT=true`，部署产物不是 `fixtures/demo-release.json` 的演示内容（M5 上线阻断）。
- [ ] 迁移在备份后执行，失败可中止；`mysql-migrations` 门禁（PR #7）通过。
- [ ] 部署后 smoke 与 30 分钟观察完成，回滚镜像/静态版本可用；单机可用性偏差已签收（B-05）。

## 9. 未决事项

以下事项不阻塞本文评审，但必须在对应里程碑前确定：

1. **部署形态**：systemd 单机还是容器/编排；镜像仓库与主机管理方式（D-01/D-09）。
2. **域名方案**：管理端独立域名还是同域 `/admin/`；API 是否独立域名（D-03）。
3. **CDN / 对象存储供应商**：媒体与发布产物的迁移时间表（D-04，spec 第 15 章）。
4. **可观测性栈**：日志、指标、告警、追踪的选型与保留周期（D-07）。
5. **共享限流存储**：多实例上线前必须确定（D-11）。
6. **备份工具与保留策略**：全量/增量、异地保存、加密与演练频率（D-10）。
7. **Worker 配置命名与入口**：`CMS_RELEASES_ROOT` 等变量、Worker 启动命令与进程管理（D-05/D-08）。
8. **管理端生产路径**：M2 部署评审确认 Vite `base` 与 Nginx 路由（D-03）。
9. **发布保留数量与磁盘预算**：结合 500 页构建产物大小与发布频率测算（D-10/D-13）。
10. **是否需要多实例/只读副本**：当前应用连接主库；引入副本时必须明确发布指针与读一致性策略（2.3）。
11. **发布激活顺序的源文档同步**：3.1 已给出统一协议（DB CAS → 指针同步 → active 确认）；spec 7.6 与 data-model 7.5 需在 M3 实现前同步修订。若评审否决该协议，必须在 B-02 记录替代方案（如显式 `serving_release_id`）及故障注入结果，不能保留两套顺序。
12. **M4 阻断项责任与排期**：B-01（默认数据库凭据硬校验）、B-02（激活协议与故障注入）、B-04（审计授权）、B-05（可用性偏差签收）需要明确负责人和完成日期；全部关闭前不得上线。B-03 已落地（PR #7）。
13. **CSP 图片白名单跨轨跟踪**：spec 9.3 与 M2 `safeImageSrc` 需和 6.2 的 `img-src` 目标态对齐；不阻塞本文档合并，由规格/M2 轨跟踪。

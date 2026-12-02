# cms-site

单站点企业官网 CMS：FastAPI 后端 + Vue 3 管理端/公开站点，页面由受 schema 约束的区块装配，发布采用 SSG，接口契约先行。

## 当前状态

M0–M4 已完成，M5 门禁收口已落地：

- 仓库脚手架：FastAPI 应用、配置、数据库基础、`cms` 领域包边界、Alembic 迁移环境、36 个 pytest 基线测试（行/分支覆盖率 100%）。
- 正式规格：`docs/spec.md` 覆盖 MVP 范围、非目标、角色权限矩阵、内容模型、区块协议、状态机、SEO、安全与验收标准。
- API 契约：`contracts/openapi.yaml`（61 个操作）+ 确定性锁文件 `contracts/openapi.lock.json`。
- 追踪链：`docs/traceability.json`（F → WF → SM → CMP → API → AC → 测试），`covered` 验收标准由 JUnit 实际执行记录对账，非状态型工作流必须给出理由码。
- CI 门禁：ruff、mypy、pytest + JUnit、行/分支覆盖率各 ≥ 80% 硬门禁、契约覆盖检查、追踪链检查、Vue/pnpm 全套检查、组件覆盖率、Bandit SAST、Gitleaks 与依赖审计，并由 `ci-gate` 统一阻断；nightly 另跑真实 MySQL 核心 E2E。

M0 不包含业务端点实现；除 `/healthz` 外的接口按契约在 M1–M3 落地。

## 技术栈

- 后端：Python 3.11+、FastAPI、Pydantic v2、SQLAlchemy 2.x、Alembic、MySQL 8.0+
- 前端（M2 起）：Vue 3 + TypeScript + Vite；类型从契约生成
- 发布：静态站点生成（SSG），发布批次 + outbox/job_runs 租约 Worker 幂等
- 测试：pytest；契约与追踪链由独立脚本校验

## 目录结构

```text
.
├── backend/
│   ├── app/
│   │   ├── main.py                 # FastAPI 入口
│   │   ├── config.py               # CMS_* 环境变量配置
│   │   ├── db.py                   # SQLAlchemy 引擎/会话/Base
│   │   ├── errors.py               # 统一错误响应与 request_id
│   │   ├── api/                    # HTTP 路由（M0 仅健康检查）
│   │   ├── security/               # 认证会话、RBAC（M1）
│   │   └── cms/
│   │       ├── content/            # 站点/频道/页面/文章/标签/导航
│   │       ├── composition/        # 区块协议与注册表
│   │       ├── media/              # 媒体上传与校验
│   │       └── publishing/         # 发布、预览、SEO、sitemap
│   ├── alembic/                    # 迁移环境与基线版本
│   ├── alembic.ini
│   └── tests/                      # pytest 脚手架级测试
├── contracts/
│   ├── openapi.yaml                # 契约源（唯一事实来源）
│   └── openapi.lock.json           # 生成物，CI 校验无漂移
├── docs/
│   ├── README.md                   # 文档索引
│   ├── spec.md                     # 产品与技术规格
│   ├── data-model.md               # 数据模型设计
│   ├── acceptance-tests.md         # 验收测试计划
│   ├── security-ac.md              # 安全验收标准（AC-SEC）
│   ├── ci-gates.md                 # CI 门禁设计
│   └── traceability.json           # 机器可读追踪链
├── scripts/
│   ├── contract_lib.py             # 契约读取/规范化
│   ├── generate_openapi_lock.py    # 生成锁文件
│   ├── check_contract.py           # 契约 lint、锁文件与运行时 path/method 覆盖检查
│   ├── check_coverage.py           # 行/分支覆盖率硬门禁
│   └── check_traceability.py       # 追踪链、状态机理由与 JUnit 对账
├── web/                            # Vue 3 管理端、公开站点、组件包与 API client
├── reports/                        # pytest JUnit 等本地/CI 产物（不提交）
├── .github/workflows/ci.yml        # PR 门禁
├── Makefile
├── DEVELOPMENT.md                  # 本地开发与环境说明
└── pyproject.toml
```

## 快速开始

前置条件：Python 3.11+、MySQL 8.0+（本地可用 Docker），`make`。

```bash
make setup                 # 创建 .venv 并安装依赖
cp .env.example .env       # 按本地环境修改数据库等配置
make test                  # pytest，并生成 reports/junit.xml
make dev                   # http://localhost:8000/healthz
```

数据库迁移（可选，M0 只有基线版本）：

```bash
make migrate
```

## 常用命令

| 命令 | 作用 |
| --- | --- |
| `make setup` | 创建 `.venv` 并安装 `.[dev]` 依赖 |
| `make lint` | ruff 检查 + 格式检查 |
| `make format` | ruff 自动修复与格式化 |
| `make typecheck` | mypy（应用、测试、脚本） |
| `make test` | pytest，并生成 `reports/junit.xml` |
| `make test-cov` | pytest + `coverage.json` + JUnit + 行/分支覆盖率硬门禁 |
| `make check-coverage` | 校验 `coverage.json` 的行/分支覆盖率均 ≥ 80% |
| `make openapi` | 从 `contracts/openapi.yaml` 生成 `openapi.lock.json` |
| `make check-contract` | 契约 lint、锁文件同步、运行时 path/method 覆盖检查 |
| `make check-traceability` | F/WF/SM/CMP/API/AC 追踪链、状态机理由与 JUnit 对账 |
| `make check` | lint + typecheck + 覆盖率硬门禁 + 契约覆盖 + 追踪链（与 CI 一致） |
| `make migrate` | Alembic 升级到最新版本 |
| `make revision m="描述"` | 生成新的 Alembic 迁移 |
| `make dev` | 启动本地开发服务器 |

前端命令在 `web/` 下执行：

```bash
pnpm install --frozen-lockfile
pnpm lint
pnpm typecheck
pnpm test
pnpm test:coverage
pnpm coverage:changed
pnpm build
pnpm test:visual
pnpm test:e2e
pnpm check:api
```

`test:visual` 会先用稳定快照执行 `build:release`，再由静态服务器驱动 27 张截图基线。`test:e2e` 需要 MySQL 8.4，并使用真实后端、Worker、SSG 与静态站点完成发布生命周期。

> 生产公开站点构建在 `web/` 下执行：先 `rm -rf site/dist`（构建失败不会自动清理旧产物），再设置 `CMS_SITE_SNAPSHOT=<发布批次快照路径>` 并运行 `pnpm --filter @cms/site build:release`。缺少 `CMS_SITE_SNAPSHOT` 时命令非 0 退出且不回退演示快照，不得用上面的 `pnpm build` 代替。

CI 先执行现有 `pnpm test`，随后运行 `test:coverage` 与 `coverage:changed`，对 `blocks`/`ui` 执行 line、branch 和 changed coverage 90% 硬门禁。视觉回归由 built-site 执行 6 个关键区块与首页、频道、文章页 × 375/768/1440，共 27 张基线。覆盖率不能替代行为断言。

## 契约覆盖检查与追踪链

1. 修改 `contracts/openapi.yaml`；每个操作必须带唯一 `x-trace-id`、`x-required-permission`、tags、成功响应 schema、按能力声明的业务错误码（401/403/404/409/412/413/415/422/429）和统一 `default` 错误响应。所有可并发修改资源和 Update/Move 请求必须包含 `revision`；发布与回滚必须携带 `Idempotency-Key`。
2. 执行 `make openapi` 更新锁文件。
3. 同步 `docs/traceability.json` 中的 API 记录与上下游引用；非状态型工作流填写 `no_state_machine_reason`。
4. 执行 `make check`。CI 会在内存中重建锁文件内容并逐字节比较，同时检查运行时 path/method 是否已被契约覆盖。

需要区分：`check_contract.py` 是**契约覆盖检查**（规范校验、锁文件同步、运行时 path/method ⊆ 契约）；`web` job 的 `pnpm check:api` 负责从 `openapi.lock.json` 生成 TypeScript 类型并验证零漂移。字段级契约测试随实现端点补齐。详见 `docs/spec.md` 11.7。

`covered` 验收标准必须绑定 pytest nodeid，并由 `reports/junit.xml` 中的实际执行记录对账；CI 脚本类门禁使用 `gate` 状态，不能冒充测试覆盖。三级门禁、真实 MySQL 迁移往返、前端门禁、视觉回归与核心 E2E 的落地阶段见 `docs/ci-gates.md`。

追踪链编号规则与变更流程见 `docs/spec.md` 第 11 章；本地开发细节见 `DEVELOPMENT.md`。

## 文档

- [文档索引](docs/README.md)
- [产品与技术规格](docs/spec.md)
- [数据模型设计](docs/data-model.md)
- [验收测试计划](docs/acceptance-tests.md)
- [安全验收标准](docs/security-ac.md)
- [CI 门禁设计](docs/ci-gates.md)
- [开发指南](DEVELOPMENT.md)
- [API 契约](contracts/openapi.yaml)
- [追踪链](docs/traceability.json)

## 里程碑

| 里程碑 | 内容 |
| --- | --- |
| M0 | 范围与契约冻结、脚手架、CI 门禁（当前） |
| M1 | 后端认证/RBAC、内容模型与 CRUD、迁移、测试 |
| M2 | Vue 3 管理端、区块编辑器、文章编辑器、媒体库 |
| M3 | 发布 Worker、SSG、预览、SEO、sitemap/robots/301 |
| M4 | 上线加固、可观测性、性能与备份演练 |
| M5 | 门禁补齐与安全验收：required check 全量启用、P0/P1 安全 AC 关闭、证据归档 |

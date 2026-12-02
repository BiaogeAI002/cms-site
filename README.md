# cms-site

单站点企业官网 CMS：FastAPI 后端 + Vue 3 管理端/公开站点，页面由受 schema 约束的区块装配，发布采用 SSG，接口契约先行。

## 当前状态

M0（范围与契约冻结）已完成：

- 仓库脚手架：FastAPI 应用、配置、数据库基础、`cms` 领域包边界、Alembic 迁移环境、pytest 基线测试。
- 正式规格：`docs/spec.md` 覆盖 MVP 范围、非目标、角色权限矩阵、内容模型、区块协议、状态机、SEO、安全与验收标准。
- API 契约：`contracts/openapi.yaml`（58 个操作）+ 确定性锁文件 `contracts/openapi.lock.json`。
- 追踪链：`docs/traceability.json`（F → WF → SM → CMP → API → AC → 测试）。
- CI 门禁：ruff、mypy、pytest、契约锁/覆盖检查、追踪链检查。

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
│   ├── spec.md                     # 产品与技术规格
│   └── traceability.json           # 机器可读追踪链
├── scripts/
│   ├── contract_lib.py             # 契约读取/规范化
│   ├── generate_openapi_lock.py    # 生成锁文件
│   ├── check_contract.py           # 契约 lint 与运行时覆盖检查
│   └── check_traceability.py       # 追踪链完整性检查
├── web/                            # 前端占位（M2 开始）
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
make test                  # pytest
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
| `make test` | pytest |
| `make test-cov` | pytest + 覆盖率报告 |
| `make openapi` | 从 `contracts/openapi.yaml` 生成 `openapi.lock.json` |
| `make check-contract` | 契约规范校验、锁文件同步、运行时覆盖检查 |
| `make check-traceability` | F/WF/SM/CMP/API/AC 追踪链校验 |
| `make check` | lint + typecheck + test + 契约 + 追踪链（与 CI 一致） |
| `make migrate` | Alembic 升级到最新版本 |
| `make revision m="描述"` | 生成新的 Alembic 迁移 |
| `make dev` | 启动本地开发服务器 |

## 契约与追踪链

1. 修改 `contracts/openapi.yaml`；每个操作必须带唯一 `x-trace-id`、`x-required-permission`、tags、成功响应 schema 和统一 `default` 错误响应。
2. 执行 `make openapi` 更新锁文件。
3. 同步 `docs/traceability.json` 中的 API 记录与上下游引用。
4. 执行 `make check`，CI 会重新生成锁文件并逐字节比较，任何漂移都会失败。

追踪链编号规则与变更流程见 `docs/spec.md` 第 11 章；本地开发细节见 `DEVELOPMENT.md`。

## 文档

- [产品与技术规格](docs/spec.md)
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

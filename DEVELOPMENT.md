# 开发指南

## 1. 前置条件

- Python 3.11+
- MySQL 8.0+（生产与本地迁移；M0 脚手架测试不连接数据库）
- Node.js 22+（M2 前端开始后需要）
- GNU Make

本地 MySQL 可用 Docker 启动：

```bash
docker run --name cms-mysql -p 3306:3306 \
  -e MYSQL_DATABASE=cms -e MYSQL_USER=cms -e MYSQL_PASSWORD=cms \
  -e MYSQL_ROOT_PASSWORD=root -d mysql:8.4
```

## 2. 初始化

```bash
make setup
cp .env.example .env
```

`.env` 已被 `.gitignore` 忽略；只提交 `.env.example`，不得把真实密钥写入仓库。

## 3. 环境变量

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `CMS_ENV` | `dev` | `dev` / `test` / `prod`；`prod` 关闭交互式文档 |
| `CMS_DATABASE_URL` | `mysql+pymysql://cms:cms@127.0.0.1:3306/cms` | SQLAlchemy 连接串 |
| `CMS_SECRET_KEY` | 进程内随机生成 | **生产必须显式设置**（≥32 字符），用于会话与预览令牌签名；显式空值会被拒绝 |
| `CMS_SESSION_COOKIE_NAME` | `cms_session` | 会话 Cookie 名 |
| `CMS_SESSION_TTL_SECONDS` | `28800` | 会话有效期（8 小时） |
| `CMS_COOKIE_SECURE` | `false` | 生产环境必须为 `true` |
| `CMS_COOKIE_SAMESITE` | `lax` | `lax` / `strict` / `none` |
| `CMS_PREVIEW_TOKEN_TTL_SECONDS` | `1800` | 预览令牌有效期（30 分钟） |
| `CMS_UPLOAD_MAX_BYTES` | `10485760` | 上传大小上限（10 MiB） |
| `CMS_ALLOWED_ORIGINS` | `[]` | CORS 白名单，JSON 数组 |
| `CMS_LOG_LEVEL` | `INFO` | 日志级别 |

## 4. 本地运行

```bash
make dev
curl http://localhost:8000/healthz
```

交互式文档在 `CMS_ENV=dev` 时可通过 `http://localhost:8000/docs` 查看；生产环境关闭。

## 5. 数据库迁移

```bash
make migrate              # 升级到 head
make revision m="初始化内容表"   # 生成迁移（autogenerate，需要数据库可连）
```

- Alembic 配置在 `backend/alembic.ini`，环境脚本在 `backend/alembic/env.py`。
- 数据库地址统一读取 `CMS_DATABASE_URL`，不在迁移配置里硬编码。
- M0 只有基线版本 `0001_baseline`，不创建业务表。
- 生成迁移后必须人工检查 `upgrade` 与 `downgrade`，并在 PR 中说明数据迁移影响。

## 6. 测试与质量门禁

```bash
make lint          # ruff check + ruff format --check
make typecheck     # mypy（strict）
make test          # pytest
make test-cov      # 覆盖率报告
make check         # 与 CI 相同：lint + typecheck + test + 契约 + 追踪链
```

- 测试从 `backend/tests` 收集；`pyproject.toml` 已配置 `pythonpath = ["backend"]`。
- M0 的测试覆盖健康检查、request_id、统一错误格式与 500 不泄露细节。
- M1 起核心模块覆盖率目标 ≥ 80%，新增功能必须附带测试。

## 7. 契约变更流程

1. 修改 `contracts/openapi.yaml`。新操作必须包含：
   - 唯一 `operationId` 与 `x-trace-id`（`API-xxx`）；
   - `x-required-permission`（取值见 `docs/spec.md` 4.2 权限矩阵）；
   - 至少一个 tag、成功响应 schema、`default` 统一错误响应；
   - 管理端写操作声明 `X-CSRF-Token`，管理端操作声明 `sessionCookie`。
2. `make openapi` 生成 `contracts/openapi.lock.json`。
3. 更新 `docs/traceability.json` 的 API 记录（operationId/方法/路径/权限/组件/AC）。
4. `make check` 通过后提交；锁文件必须与源契约一起提交，CI 会拒绝漂移。

运行时覆盖检查会导入 FastAPI 应用并比对 `app.openapi()`：实现中新增的路径/方法如果没有先写入契约，CI 会失败。

## 8. 追踪链维护

- 编号规则：`F`（功能）→ `WF`（工作流）→ `SM`（状态机）→ `CMP`（组件）→ `API` → `AC`（验收标准）→ 测试。
- `docs/traceability.json` 中的引用必须双向一致：功能列出的工作流必须反向指向该功能，组件与 API 同理。
- 每条 API 的 operationId、方法、路径、权限必须与契约完全一致。
- 所有受保护端点必须被 `WF-002`（RBAC 横切）覆盖。
- 已覆盖（`test_status=covered`）的 AC 必须绑定真实存在的测试文件；未实现的 AC 标为 `planned`，并写明验证方式。
- 新增或删除编号时同步更新 `docs/spec.md` 第 11 章。

## 9. CI

`.github/workflows/ci.yml` 在 PR 与 main push 时运行两个并行任务：

- `quality`：ruff lint、ruff format check、mypy、pytest（含覆盖率输出）。
- `contract`：`check_contract.py`、`check_traceability.py`。

任何一步失败即红。合并前必须两个任务全绿，并保证分支与 `main` 同步、无冲突。

## 10. Git 约定

- 分支：功能分支从 `main` 切出，例如 `m0/scope-contract-scaffold`。
- 提交信息使用 Conventional Commits：`feat:`、`fix:`、`docs:`、`test:`、`chore:`、`ci:`。
- 文档使用中文；代码注释说明业务规则与边界，不写无信息量的翻译式注释。
- 不提交 `.env`、密钥、生成的数据库文件与本地发布产物。

## 11. 常见问题

**`make setup` 使用了错误的 Python 版本**：显式指定 `make setup PYTHON=python3.11`。

**迁移连接失败**：确认 MySQL 已启动、`.env` 中 `CMS_DATABASE_URL` 正确；容器启动需要数秒初始化。

**契约检查提示锁文件过期**：执行 `make openapi` 后提交 `contracts/openapi.lock.json`。

**运行时路径未在契约中定义**：先更新契约并生成锁文件，再新增路由；M0 只允许 `/healthz`。

**mypy 报 `app.main` 缺少类型标记**：确认以可编辑模式安装（`make setup`），并保留 `backend/app/py.typed`。

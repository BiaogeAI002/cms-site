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
| `CMS_COOKIE_SECURE` | `false` | 生产环境必须为 `true`，否则启动失败 |
| `CMS_COOKIE_HTTPONLY` | `true` | 生产环境必须保持 `true` |
| `CMS_COOKIE_SAMESITE` | `lax` | `lax` / `strict` / `none`；`none` 必须配合 Secure |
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

## 6. 测试、覆盖率与质量门禁

```bash
make lint            # ruff check + ruff format --check
make typecheck       # mypy（strict）
make test            # pytest + reports/junit.xml
make test-cov        # pytest + coverage.json + JUnit + 行/分支覆盖率硬门禁
make check-coverage  # 单独校验 coverage.json
make check           # 与 CI 相同：lint + typecheck + 覆盖率 + 契约覆盖 + 追踪链
```

- 测试从 `backend/tests` 收集；`pyproject.toml` 已配置 `pythonpath = ["backend"]`。
- M0 的测试覆盖健康检查、request_id、统一错误格式、数据库脚手架与生产配置约束。
- **覆盖率硬门禁**：`pyproject.toml` 的 `fail_under = 80` 作为合并覆盖率兜底；`scripts/check_coverage.py` 还会分别校验行覆盖率与分支覆盖率各 ≥ 80%，任一不达标 CI 变红。
- **JUnit 对账**：`make test` 与 `make test-cov` 都会生成 `reports/junit.xml`；`check_traceability.py` 用它确认 `covered` AC 绑定的 pytest nodeid 真实执行且通过。缺失 JUnit 报告或测试被跳过都会失败。
- M0 当前 36 个测试，行/分支覆盖率均为 100%；新增功能必须附带测试并保持阈值以上。

## 7. 契约变更与覆盖检查

1. 修改 `contracts/openapi.yaml`。新操作必须包含：
   - 唯一 `operationId` 与 `x-trace-id`（`API-xxx`）；
   - `x-required-permission`（取值见 `docs/spec.md` 4.2 权限矩阵）；
   - 至少一个 tag、成功响应 schema、`default` 统一错误响应；
   - 管理端写操作声明 `X-CSRF-Token`，管理端操作声明 `sessionCookie`；
   - 所有可并发修改资源暴露 `revision`，Update/Move 请求体 required `revision`；
   - 按端点能力声明 401/403/404/409/412/413/415/422/429 业务错误码；
   - 创建发布与回滚声明必填 `Idempotency-Key`；
   - `NavItem.url` 与 SEO URL 使用协议白名单 pattern。
2. `make openapi` 生成 `contracts/openapi.lock.json`。
3. 更新 `docs/traceability.json` 的 API 记录（operationId/方法/路径/权限/组件/AC）。
4. `make check` 通过后提交；锁文件必须与源契约一起提交，CI 会在内存中重建锁文件并逐字节比较，拒绝任何漂移。

`scripts/check_contract.py` 是**契约覆盖检查**：源契约规范校验、锁文件逐字节一致、操作元数据完整，以及导入 FastAPI 应用比对 `app.openapi()` 后要求运行时 **path/method** 已被契约覆盖。它不是字段级或前端类型的零漂移检查。M2 前端出现后，再增加“由 `openapi.lock.json` 生成 TypeScript 类型 → `git diff --exit-code`”的零漂移门禁，并补齐已实现端点的字段级契约测试（见 `docs/spec.md` 11.7）。

## 8. 追踪链维护

- 编号规则：`F`（功能）→ `WF`（工作流）→ `SM`（状态机）→ `CMP`（组件）→ `API` → `AC`（验收标准）→ 测试。
- `docs/traceability.json` 中的引用必须双向一致：功能列出的工作流必须反向指向该功能，组件与 API 同理。
- 每条 API 的 operationId、方法、路径、权限必须与契约完全一致。
- 所有受保护端点必须被 `WF-002`（RBAC 横切）覆盖。
- 每条工作流必须二选一：绑定至少一个 SM，或提供 `no_state_machine_reason: {code, note}`；空的 `state_machines` 数组不再被接受。理由码见 `docs/spec.md` 11.3.1。
- 验收标准状态：
  - `covered`：`tests` 必须是 pytest nodeid；`reports/junit.xml` 中必须存在同名 testcase，且实际执行结果为 passed（skip/failure/error 都不算）。
  - `gate`：`tests` 必须是 `scripts/*.py` 门禁脚本，脚本需存在且出现在 `.github/workflows/ci.yml` 中。
  - `planned`：尚未实现，允许 `tests` 为空，并写明验证方式。
- 先运行 `make test` 生成 JUnit，再运行 `make check-traceability`；`make check` 会自动按顺序执行。
- nightly 在 Playwright E2E 完成后运行 `check_traceability.py --web-junit web/test-results/e2e-junit.xml`；提供 Web JUnit 时，E2E 证据必须按实际 testcase 对账并通过，不再只检查文件路径或 workflow 文本。
- 新增或删除编号时同步更新 `docs/spec.md` 第 11 章。

## 9. CI 与三级门禁

`.github/workflows/ci.yml` 在 PR、main push 和 nightly 复用时运行以下任务，`ci-gate` 汇总全部结果，任一必需任务非 success 即整体变红：

- `quality`：ruff lint、ruff format check、mypy、pytest（生成 `coverage.json` 与 JUnit）、`check_coverage.py` 行/分支阈值检查。
- `contract`：先跑 pytest 生成 JUnit 证据，再执行 `check_contract.py`（契约覆盖检查）与 `check_traceability.py`（JUnit 对账与禁止跳过用例）。
- `web`：前端 lint、typecheck、单元/组件测试、覆盖率、built-site 视觉回归、构建与生成 API 类型零漂移检查。
- `mysql-migrations`：真实 MySQL 8.4 上的迁移往返、`alembic check` 漂移检查与 MySQL 并发/租约测试。
- `sast`：Bandit 扫描后端应用，并归档 SAST 证据。
- `secret_scan`：Gitleaks 扫描变更历史中的密钥。
- `dependency_audit`：按锁文件审计 Python 依赖的已知漏洞。
- `supply_chain`：使用锁文件生成 CycloneDX SBOM，并上传 artifact `sbom-cyclonedx`。
- `ci-gate`：要求以上任务全部 success。

合并前必须全部任务全绿，并保证分支与 `main` 同步、无冲突。

`.github/workflows/nightly.yml` 每日和手动执行，复用 CI 后增加真实 MySQL 核心 E2E（API + 浏览器 + Worker + `build:release` + 静态站点）与 `nightly-gate`。任何 required job 失败、跳过或缺失即红。

### Python 依赖安装

`quality`、`contract`、`mysql-migrations` 三个任务都从 `requirements.lock` 安装，pip 缓存键也指向该锁文件：

```bash
python -m pip install --upgrade pip
pip install --require-hashes -r requirements.lock
pip install --no-build-isolation -e . --no-deps
```

`--require-hashes` 保证安装的每个包都与锁文件中的版本和哈希完全一致；`--no-build-isolation` 关闭 PEP 517 隔离构建环境，项目直接使用锁文件里固定的 setuptools（84.2.1）构建，不再从 PyPI 临时下载 setuptools/wheel；`--no-deps` 让项目本体只做构建安装，不再由 pip 重新解析依赖。

锁文件由 uv 生成：

```bash
uv pip compile pyproject.toml --extra dev --python-version 3.11 --generate-hashes --output-file requirements.lock
```

锁范围是 `[project].dependencies` 与 `[project.optional-dependencies].dev`（运行时依赖 + 开发/测试/审计工具），面向 Python 3.11。`[build-system]` 声明 setuptools 与 wheel：setuptools 已通过 dev extra 锁在文件内并用于构建；wheel 包不进入运行环境、当前锁定的 setuptools 已内置 wheel 构建能力，因此不在锁文件中；若未来 setuptools 变更导致构建需要 wheel，须将其纳入锁文件。

任何新增的 CI Python 安装步骤（包括 web job 中为 Python 集成测试新增的步骤）都必须使用上述 hashed lock 方式，不得使用 `pip install -e ".[dev]"` 这类重新解析依赖的写法。

### 供应链检查分工

- `dependency_audit`（`security / Python dependency audit`）：执行 `pip-audit -r requirements.lock --strict --vulnerability-service osv`，审计锁文件中的已知漏洞。
- `supply_chain`（`security / supply chain (SBOM)`）：只负责用 `cyclonedx-py requirements requirements.lock` 生成 SBOM，并上传 artifact `sbom-cyclonedx`，不再重复做漏洞审计。

两者通过 `uvx` 固定版本运行（pip-audit 2.9.0、cyclonedx-bom 9.0.2），无需在 CI 中预装。

修改 `pyproject.toml` 依赖后必须重新生成并提交 `requirements.lock`，否则 CI 仍会按旧锁文件安装，导致依赖缺失或版本不一致。

门禁分层与落地阶段见 `docs/spec.md` 11.8：M0 固化 PR 级门禁；M1 首个业务 PR 前补真实 MySQL 迁移往返与 nightly；M2 加前端门禁与生成类型零漂移；M3 加视觉回归与核心 E2E。

## 10. Git 约定

- 分支：功能分支从 `main` 切出，例如 `m0/scope-contract-scaffold`。
- 提交信息使用 Conventional Commits：`feat:`、`fix:`、`docs:`、`test:`、`chore:`、`ci:`。
- 文档使用中文；代码注释说明业务规则与边界，不写无信息量的翻译式注释。
- 不提交 `.env`、密钥、生成的数据库文件与本地发布产物。

## 11. 常见问题

**`make setup` 使用了错误的 Python 版本**：显式指定 `make setup PYTHON=python3.11`。

**迁移连接失败**：确认 MySQL 已启动、`.env` 中 `CMS_DATABASE_URL` 正确；容器启动需要数秒初始化。

**契约覆盖检查提示锁文件过期**：执行 `make openapi` 后提交 `contracts/openapi.lock.json`。

**运行时路径未在契约中定义**：先更新契约并生成锁文件，再新增路由；M0 只允许 `/healthz`。

**追踪链提示缺少 JUnit 或找不到测试节点**：先运行 `make test` 生成 `reports/junit.xml`；`covered` AC 只能绑定实际执行并通过的 pytest nodeid，被 skip 的测试不算覆盖。

**覆盖率门禁失败**：查看 `coverage.json` 或 `make test-cov` 输出中的缺失行/分支；阈值是行、分支各 ≥ 80%，`pyproject.toml` 的 `fail_under` 只是合并覆盖率兜底。

**检查提示工作流缺少 no_state_machine_reason**：若流程确实没有状态机，按 `docs/spec.md` 11.3.1 选择理由码并填写 note；不要用空数组绕过。

**mypy 报 `app.main` 缺少类型标记**：确认以可编辑模式安装（`make setup`），并保留 `backend/app/py.typed`。

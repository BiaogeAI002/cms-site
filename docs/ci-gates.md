# cms-site CI 门禁

状态：M5 required 门禁已在 CI 落地：`quality`、`contract`、`web`、`sast`、`secret_scan`、`dependency_audit`、`mysql-migrations` 由 `ci-gate` 汇总阻断；`nightly.yml` 额外执行核心 E2E 并由 `nightly-gate` 汇总。
适用仓库：`BiaogeAI002/cms-site`
适用范围：FastAPI 后端、Vue 3 管理端、公开站点、组件包、SSG 发布产物、OpenAPI 契约与追踪链

## 1. 判定原则

CI 的结论只有两种：

- **通过**：该项检查在当前提交上实际执行并成功，且有可追查的动作记录或产物。
- **不通过**：失败、跳过、取消、超时、未运行、找不到结果或只跑了不完整范围，全部按不通过处理。

覆盖率是行为测试的补充，不是验收结论。一个提交即使达到覆盖率门槛，缺少验收条件、契约测试、迁移回退或关键页面行为断言，仍然不能合并。

每次 PR 必须记录：

- 当前 head SHA；
- 实际执行的命令；
- 每项命令的真实结果；
- 未运行项及具体阻塞条件；
- CI run URL 或可复查的等价证据。

不能使用“应该通过”“本地看起来正常”“旧提交曾经通过”代替当前提交的证据。

## 2. 三级门禁

### 2.1 PR 快速档

触发：每个面向 `main` 的 PR、`feat/**` 推送、手动执行。

必跑范围：

| 范围 | 检查 |
| --- | --- |
| 变更规划 | 计算 merge-base 与变更路径；无法识别的路径回退全量，不能静默缩成空检查 |
| 仓库卫生 | `git diff --check`；提交中不得包含密钥、环境文件、构建产物或变更范围外文件 |
| 后端静态检查 | Ruff lint、Ruff format check、mypy strict |
| 后端测试 | 受影响单元与集成测试；迁移、共享基础设施、契约或测试夹具变化时回退全量后端 |
| 契约 | 源契约规范校验；`contracts/openapi.lock.json` 重新生成后逐字节一致；运行时不得出现契约外操作 |
| 生成类型 | `web/packages/api-client` 生成后必须 `git diff --exit-code` 为零 |
| 追踪链 | F/WF/SM/CMP/API/AC 双向引用完整，无断链、孤儿、非法编号或契约错配 |
| 前端 | pnpm frozen install、ESLint、Vue typecheck、Vitest 组件测试、覆盖率、应用构建和生成类型零漂移 |
| 迁移 | 真实 MySQL 上执行 `upgrade -> downgrade base -> upgrade -> alembic check`，并校验单一 head |
| 安全 | Gitleaks 全历史密钥扫描；Bandit 扫描后端应用；pip-audit 使用 OSV 检查 Python 依赖，发现已知问题即阻断 |
| 文档 | 文档链接、JSON 和追踪矩阵通过自动检查 |

合并前必须具备所有 required check 的成功结论。PR 快速档失败时，后续 premerge 和主干检查没有意义。

### 2.2 Premerge

触发：PR 增加 `premerge` 标签、手动执行，或仓库支持合并队列后的 `merge_group`。

除 PR 快速档外，必须完整执行：

- 后端全量 pytest；
- 后端 line 与 branch 覆盖率分别达到 80%；
- CMS 组件包 line、branch 与变更行覆盖率分别达到 90%；
- 真实 MySQL 8.x 上的迁移往返与 schema 漂移检查；
- 所有前端 workspace 的 lint、typecheck、test、build；
- 契约锁、运行时契约、生成类型三方零漂移；
- 追踪链全量检查；
- 6 个关键区块（导航、Hero、富文本、图片、列表、页脚）与首页、频道、文章页在 375、768、1440 三个宽度共 27 张基线的视觉回归，页面和区块均来自 `build:release` 静态产物；
- 从契约与追踪链生成验收证据清单，所有 P0 验收项必须有执行结果。

任何 required job 失败、跳过、取消或未产出结果，`premerge` 不通过。不得通过重新跑幸存 job 或忽略 skipped job 把结论改成绿色。

### 2.3 主干与夜间

触发：推送到 `main`、每日定时、手动执行。

必须重复 premerge 的全部检查，并额外执行：

- 全量浏览器回归基于 built-site 静态服务，并按项目目标扩展跨浏览器冒烟；
- 完整 E2E，包括草稿预览、审核、发布、公开站点读取与回滚；
- SSG 全量构建和发布产物完整性检查；
- 公开站点安全响应头、robots、sitemap、canonical 与 301 产物检查；
- 依赖漏洞、密钥、许可证与高危配置扫描；
- 可观测性与迁移演练所需的基础 smoke。

主干红灯必须在下一业务合并前定位并修复；夜间红灯不能被下一天的定时运行覆盖为“已恢复”而不说明原因。

### 2.4 M5：门禁补齐与安全验收

M5 已补齐：

- required checks：`quality`、`contract`、`web`、`sast`、`secret_scan`、`dependency_audit`、`mysql-migrations`、`ci-gate`；
- `nightly.yml`：schedule/手动触发，复用 CI，并增加 MySQL-backed 核心 E2E 与 `nightly-gate`；
- 视觉回归迁到 `build:release` + `vite preview`；`site/src/entry-client.ts` 纳入覆盖率；
- 门禁接入不自动关闭安全缺陷；AC-SEC 的验收结论仍以 `docs/m5-security-acceptance.md` 为准，未关闭项必须保留为上线阻断；
- 门禁证据（CI run URL、覆盖率报告、迁移往返日志、视觉与 E2E 产物）按 `docs/acceptance-tests.md` 的证据约定归档；
- M5 退出条件：required check 全绿、P0/P1 安全 AC 无未关闭项、证据可追溯。

## 3. Required check 与汇总规则

工作流应为每类检查提供稳定名称，并由一个 `always()` 运行的汇总 job 读取各 job 结果。`ci-gate` 只有在后端、契约、Web、SAST、MySQL 迁移、Gitleaks 和依赖审计均为 `success` 时才成功；nightly 的 `nightly-gate` 同时要求可复用 CI 与核心 E2E 成功。

以下结果全部视为 `not_run` 并阻断：

- job 被条件跳过；
- step 因条件表达式未执行；
- 检查工具找不到目标目录或测试，却以退出码 0 结束；
- 覆盖率报告缺失、为空或来自不同提交；
- 追踪链中没有可执行测试，却把 AC 标成 `covered`；
- Actions 页面没有所需 job，或 required check 名称变化导致分支保护匹配不到。

仅允许因基础设施故障重跑同一提交上的同一检查。重跑前必须保留第一次失败证据；业务测试失败不得靠重跑掩盖。

## 4. 覆盖率门槛

### 4.1 后端

- line coverage ≥ 80%；
- branch coverage ≥ 80%；
- 两项独立判定，不能把总和、加权值或单项高值替代另一项；
- pytest 必须输出机器可读 JSON，阈值脚本读取本次唯一报告；
- 报告缺失、`num_statements=0`、`num_branches=0` 或读取到旧报告均失败；
- 迁移文件、生成代码和明确排除的兼容分支不得用宽泛 `no cover` 绕过。

### 4.2 CMS 组件包

组件包包括设计令牌、基础组件、区块渲染器、区块编辑器及组件注册表。以下三项独立判定：

- line coverage ≥ 90%；
- branch coverage ≥ 90%；
- 相对 PR merge-base 的变更行覆盖率 ≥ 90%。

`blocks` 与 `ui` 统一由 `web/vitest.config.ts` 生成覆盖率报告；纯 CI、文档或后端 PR 仍生成真实覆盖率报告。新增组件没有测试、测试文件为空或只渲染外壳而没有行为断言，不能算覆盖。

CI 直接调用 Web 内的统一脚本：`pnpm test:coverage` 执行包级 90% 硬阈值，`pnpm coverage:changed` 对 `origin/main` 的变更行执行 90% 硬阈值。脚本存在时必须执行并成功；只有兼容旧分支时才允许在缺失脚本的情况下记录明确的未启用日志，不在 CI 侧重复实现覆盖率逻辑。

### 4.3 行为断言

覆盖率不能替代以下断言：

- props、emits、slots 和生成 DOM 的可观察结果；
- loading、empty、error、disabled、permission denied 等状态；
- 未知或版本不兼容区块的安全降级；
- 键盘操作、焦点恢复、表单错误关联和可访问名称；
- 375、768、1440 三种宽度下的布局与溢出；
- 请求失败后不复用旧数据、不伪造成功结果；
- API 状态码、错误码、持久化副作用、审计与租户/站点隔离。

## 5. 契约检查

契约源为 `contracts/openapi.yaml`，锁文件为 `contracts/openapi.lock.json`，前端类型只从锁文件生成。

每次 PR 必须验证：

1. 源契约通过 OpenAPI 规范校验；
2. 重新生成锁文件后与提交内容逐字节一致；
3. `operationId`、`x-trace-id`、方法、路径、权限码、标签和成功/错误响应声明合法且唯一；
4. 运行时暴露的操作不得超出契约；
5. 追踪链中标记为已实现的 API 必须在运行时可访问，且响应状态与 schema 定义匹配；
6. 生成的 TypeScript 类型与锁文件一致，生成后工作区无 diff；
7. 删除或重命名 operation 时必须先处理引用、生成类型和验收测试。

M0 只实现 `/healthz` 时，允许其他契约操作处于 planned 状态，但不能把它们报告为 runtime-covered。M1 起，每实现一个端点就把它从 planned 推进到 implemented，并增加契约与行为测试。

M1 契约门禁的已知边界：`scripts/check_contract.py` 验证 path/method 子集、锁文件和静态约束，但尚未逐字段比较运行时 DTO、全部错误状态码与生成类型。M2 必须在 `packages/api-client` 生成后增加零 diff，并补运行时字段级契约测试；M1 不得把 path/method 通过解释成字段级零漂移。

## 6. 追踪链检查

追踪链必须形成可机读的完整关系：

```text
F -> WF -> SM -> CMP -> API -> AC -> 可执行测试/证据
```

失败条件：

- F 没有 WF 或 AC；
- WF 没有 F、SM、CMP、API 或 AC；
- SM 没有 WF，或迁移引用了未声明的状态/权限；
- CMP 没有 WF、API 或有效实现路径；
- API 没有 CMP、AC，或与 OpenAPI 的 operationId、方法、路径、权限不一致；
- AC 没有 F、优先级或验证方式；
- 任一条目只被下层引用、没有被上层引用，形成孤儿链；
- 契约操作与追踪 API 不是一一对应；
- 受保护操作没有被 RBAC 横切工作流覆盖。

状态不改变的横切工作流也必须引用受影响实体的状态机。例如权限校验引用会话状态机，公开读取引用发布批次状态机；不能用空数组规避 SM 校验。

AC 状态规则：

- `planned`：尚无实现或尚无自动化证据，必须写明验证方式和目标里程碑；
- `covered`：必须绑定真实存在且被 pytest/JUnit 实际执行的测试 nodeid；
- 只检查文件存在不够，绑定到不存在的测试函数也必须失败；
- E2E 和视觉回归证据要包含提交 SHA、环境、浏览器、视口、命令和产物位置；
- 测试被跳过时，AC 不得维持 `covered`。

## 7. 数据库迁移门禁

在独立、可丢弃的真实 MySQL 8.x 数据库上执行：

```text
alembic upgrade head
alembic downgrade base
alembic upgrade head
alembic check
```

同时检查：

- `alembic heads` 只有一个 head；
- downgrade 不只写注释或抛出“不支持回退”；
- upgrade 后 schema 与 SQLAlchemy metadata 无漂移；
- 迁移测试库名称带唯一 CI 标识，结束后只清理本 job 创建的数据库；
- 涉及数据改写时，测试必须覆盖旧数据升级、回退后的可诊断状态和再次升级；
- 无法安全回退的破坏性变更必须在单独变更评审中说明，不能用测试库“可回退”代替生产恢复方案。

基线迁移没有业务表时也必须运行同一流程，提前验证 CI 服务和命令配置。

## 8. 前端与组件门禁

### 8.1 静态与单元测试

根目录执行：

```text
pnpm install --frozen-lockfile
pnpm -r run lint
pnpm -r run typecheck
pnpm -r test
pnpm -r run build
```

仓库实际工作目录为 `web/`，CI 在 `working-directory: web` 下执行 `pnpm lint`、`pnpm typecheck`、`pnpm test`、`pnpm build` 和 `pnpm check:api`。`test:coverage`/`coverage:changed` 与 `test:visual` 在对应脚本存在时执行并成为硬门禁；不存在时日志明确标记还未启用。共享 UI、区块 schema、API client 或设计令牌变化时，必须回退到全部依赖应用，不能只检查直接改动文件。

### 8.2 组件测试

每个组件至少覆盖：

- 默认与最小 props；
- loading、empty、error、disabled；
- 用户交互产生的 emit 或状态变化；
- 无权限和未知区块降级；
- 可访问名称、键盘操作和焦点行为；
- 禁止仅用 `toMatchSnapshot()` 充当全部行为断言。

### 8.3 视觉回归

关键区块在固定虚构数据下生成：

- 375 px；
- 768 px；
- 1440 px。

视觉回归必须阻断文字溢出、遮挡、交互控件丢失和公开页面布局破坏。页面必须由 `build:release` 生成，并由静态服务器提供；不能以 Vite dev server 通过代替。动画、字体和网络资源需在测试环境中固定；不稳定截图不能通过放宽容差长期掩盖。

### 8.4 核心 E2E

至少覆盖：

1. 管理员登录并进入受保护后台；
2. 创建频道、页面和区块，自动保存与乐观锁冲突提示；
3. 草稿预览，未发布内容不能从公开地址访问；
4. 提交审核、批准、拒绝与权限不足；
5. 发布 SSG 产物，公开页面、sitemap、robots 与 canonical 正确；
6. 回滚到上一个发布批次；
7. 富文本与上传文件的恶意输入被拒绝；
8. 站点 `site_id` 过滤生效，不能读取其他站点草稿或发布记录。

当前核心 E2E 位于 `web/tests/e2e/lifecycle.spec.ts`，在 nightly 的真实 MySQL 上执行 API + 浏览器混合链路，并验证 built-site CSP、媒体 PDF 响应头、发布、下线与回滚。nightly 随后使用后端 JUnit 与 Playwright `e2e-junit.xml` 运行追踪链对账，Web E2E testcase 必须实际执行且通过。首版不支持自定义 HTML/JS，相关限制由编辑器、清洗和 SSG 测试共同验证。

## 9. 证据与失败处理

每次 premerge 与主干运行保留：

- 覆盖率 JSON 与阈值检查输出；
- pytest JUnit 与失败 trace；
- 契约锁生成 diff；
- 生成类型 diff；
- 追踪链检查输出；
- 迁移命令日志和最终 schema 差异；
- 前端 lint/typecheck/test/build 日志；
- 视觉回归差异图；
- E2E 截图、视频、trace 与网络失败摘要；
- SSG 产物校验结果。

稳定 artifact 名称与路径见 `docs/acceptance-tests.md` 第 2.1 节。workflow 上传缺失时按门禁失败处理，不能以“日志里应该有”代替。

失败处理顺序：

1. 确认失败属于当前提交，不使用旧 run 结论；
2. 修复代码或测试，不通过降低阈值、删除断言、扩大忽略范围绕过；
3. 迁移破坏性变更走单独审查；
4. 无法运行的外部能力标 `not_run` 并说明解除条件；
5. 重新执行同一提交的完整 required 集，而不是只跑刚修复的 job。

## 10. M0 收口检查清单

- [ ] `docs/ci-gates.md` 评审通过并冻结为 M0 门禁基线。
- [ ] 契约源、锁文件和追踪链 JSON 均可解析，operationId 与 API 一一对应。
- [ ] 追踪链不存在空 SM、断链或孤儿条目。
- [ ] `.github/workflows/ci.yml` 的 required check 名称和汇总规则与本文一致。
- [ ] 后端覆盖率配置具备独立 line/branch 80% 硬失败，不再只输出百分比。
- [ ] MySQL 迁移 job 已在基线迁移上执行 `upgrade -> downgrade -> upgrade -> check`。
- [ ] Web 内 coverage 与 changed-coverage 脚本已提供，CI 只负责调用其结果。
- [ ] `web` job 已执行 lint、typecheck、test:coverage、coverage:changed、build、视觉回归和 API 类型零漂移。
- [ ] Gitleaks 与 Python 依赖审计已接入，并由 `ci-gate` 汇总阻断。
- [ ] 视觉回归已执行 27 张固定基线（6 区块 + 3 类页面，各 3 个宽度）；nightly 的 MySQL-backed 核心 E2E 与 `nightly-gate` 已启用。
- [ ] PR 模板要求填写摘要、假设、未决项、执行命令、结果和 `not_run`。
- [ ] 任何 skipped、neutral、cancelled 或缺失 required check 均不能形成绿色汇总。

M0 可以只有后端基线代码，但不能把“尚未启用的前端门禁”报告成通过。M0 结论文本应明确列出未启用项及其启用里程碑。

## 11. M1 起执行顺序

1. 从最新 `main` 切出业务分支，先更新 F/WF/SM/CMP/API/AC 与 OpenAPI。
2. 生成锁文件和前端类型，运行契约、追踪链及零漂移检查。
3. 先写失败测试，再实现认证/RBAC、内容模型和 API。
4. 每完成一个可观察业务切片，执行受影响后端测试和 PR 快速档。
5. 数据库模型落地后运行真实 MySQL 迁移往返，校验单 head 与 schema 无漂移。
6. 前端组件进入 M2 后，为组件契约、状态矩阵和无障碍测试建立基线。
7. 合并前打 `premerge`，执行全量后端、组件、视觉与核心 E2E，并生成证据清单。
8. 只用当前 head 的 required check 成功结论进入合并评审；未运行项继续阻断。
9. 合并到主干后重复全量门禁，保留主干 run URL 和发布产物摘要。

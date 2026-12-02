# cms-site 文档索引

本目录是 cms-site 的设计、验收与门禁文档入口。`docs/spec.md` 是产品与技术的唯一事实来源，其余文档是它的展开、测试化或机器可读配套；文档之间出现冲突时，以 `docs/spec.md` 与 `docs/traceability.json` 为准，并在修订时同步两处。

仓库根目录的 [README.md](../README.md) 与 [DEVELOPMENT.md](../DEVELOPMENT.md) 是使用与开发入口，不属于本目录的设计文档。

## 1. 文档清单

| 文档 | 一句话说明 | 适用阶段 | 维护约定 |
| --- | --- | --- | --- |
| [spec.md](spec.md) | 产品与技术规格：MVP 范围、角色权限、内容模型、区块协议、状态机、SEO、安全、API 约定、追踪链编号与里程碑（M0 已冻结）。 | M0–M5（编号与契约在 M0 冻结，各章能力随里程碑实现） | 产品/架构负责人维护；任何变更按 spec 11.6 流程同步契约、锁文件、`traceability.json` 与测试。 |
| [data-model.md](data-model.md) | 数据模型设计：表结构、站点隔离、软删除与版本分工、发布批次与 outbox/job_runs 等数据层规则。 | M0 设计基线，M1 用于 Alembic 迁移与领域实现 | 后端/数据负责人维护；改表结构必须同步迁移与契约，第 11 节待协调项关闭前不得视为已对齐。 |
| [acceptance-tests.md](acceptance-tests.md) | MVP 验收测试计划：测试层级与证据约定、测试数据基线、AC 用例与 CRUD/E2E 补充用例、GAP 清单。 | M0 计划冻结，M1–M4 随实现逐条转为自动化 | QA/测试负责人维护；AC 落地后绑定真实 pytest nodeid/JUnit 结果，并更新 `traceability.json` 的 `test_status`。 |
| [security-ac.md](security-ac.md) | 安全验收标准（AC-SEC-01~24）：P0 认证/RBAC/站点隔离/XSS/上传安全，P1 CSRF、审计、响应头、供应链与配置。 | M0 设计，P0 随 M1 落地，P1 在 M5 安全验收前关闭 | 安全/后端负责人维护；编号只追加、不删除已生效条目；spec AC 编号变化时复核第 6 章映射。 |
| [ci-gates.md](ci-gates.md) | CI 门禁设计：三级门禁（PR 快速档 / Premerge / 主干与夜间）、覆盖率门槛、契约/追踪链/迁移/前端门禁与 M0 收口清单。 | M0 冻结 PR 级门禁；M1 数据层与 nightly，M2 前端，M3 视觉回归/E2E，M4 发布门禁，M5 门禁补齐与安全验收 | CI/平台负责人维护；门禁变更同步 `.github/workflows/ci.yml` 与 spec 11.8。 |
| [traceability.json](traceability.json) | 机器可读追踪链：F → WF → SM → CMP → API → AC → 测试，由 `scripts/check_traceability.py` 校验。 | M0–M4 全程，CI 强制 | 所有修改契约或功能的人同步更新；条目须与 OpenAPI 方法和路径逐项一致。 |
| deployment.md（文档就绪；B-03 已落地（PR #7），B-01/02/04/05 阻断实施；1.5 增加 M5 生产构建门禁） | M4 部署方案：拓扑、发布与回滚流程、配置与密钥、可观测性、上线阻断项；1.5 规定公开站点生产构建必须使用 `build:release` + `CMS_SITE_SNAPSHOT`。 | M4 | 平台/运维负责人维护；B-01/02/04/05 关闭前不得视为可上线；未接入 `build:release` 的部署 workflow 不得上线（M5）。 |

> 里程碑口径：M0–M5 见 `spec.md` 第 13 章与根目录 README；M5（门禁补齐 + 安全验收）的门禁细则见 `ci-gates.md` 2.4。

## 2. 文档关系与优先级

- `spec.md`：唯一事实来源；第 11 章定义 F/WF/SM/CMP/API/AC 编号与变更流程。
- `data-model.md`：spec 第 5 章内容模型的数据层展开。
- `security-ac.md`：spec 第 9 章安全规范的测试化展开（P0/P1 分级）。
- `acceptance-tests.md`：spec 11.5 验收标准的可执行测试计划。
- `ci-gates.md`：spec 11.8 三级门禁的详细设计。
- `traceability.json`：上述文档与契约之间的机器可读索引，由 CI 校验。

冲突处理：以 `spec.md` 与 `traceability.json` 为准；修订时同步更新所有受影响文档。

## 3. 维护者约定

1. **编号**：F/WF/SM/CMP/API/AC 至少 3 位（如 `AC-001`），规则见 spec 11.1；新增或删除编号时同步更新 spec 11.5 与 `traceability.json`。
2. **AC 状态**：`covered` 必须绑定实际执行通过的 pytest nodeid（JUnit 对账）；`gate` 指向 CI 中真实执行的脚本；`planned` 允许 `tests` 为空并写明验证方式（spec 11.5）。
3. **变更顺序**：更新 spec → 修改 `contracts/openapi.yaml` → `make openapi` 生成锁文件 → 更新 `traceability.json` → `make check` 全绿（spec 11.6）。
4. **语言与链接**：文档使用中文；跨文档引用使用仓库相对路径；修改文档职责或适用阶段时同步更新本索引。
5. **新增文档**：在本索引登记一句话说明、适用阶段与维护约定，并注明与 spec 的章节对应关系；未登记的文档不进入正式引用链。

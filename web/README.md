# web（前端占位）

前端从 M2 开始实现，M0 不编写任何前端代码。

约定：

- 技术栈：Vue 3 + TypeScript + Vite。
- 类型来源：由 `contracts/openapi.lock.json` 生成，不手写接口类型。M2 接入前端构建时，CI 增加“重新生成类型后 `git diff --exit-code`”的零漂移门禁；M0 的契约覆盖检查只覆盖运行时 path/method，见 `docs/spec.md` 11.7。
- 目录规划：管理端与公开站点在同一工作区的两个应用（M2 设计评审确定具体结构）。
- 区块编辑器按 `GET /api/v1/blocks/schemas` 返回的 JSON Schema 渲染配置表单，不在前端硬编码组件字段。
- 所有管理端写请求必须携带登录响应中的 `X-CSRF-Token`。
- 前端校验仅用于体验，服务端仍会重新校验权限、区块协议与富文本白名单。

开发命令在 M2 补充；当前根目录的 `make check` 不包含前端任务。

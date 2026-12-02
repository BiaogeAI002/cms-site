# web 前端工作区（M0）

Vue 3 + TypeScript + Vite 的 pnpm workspace：管理端、公开站点、区块协议包、设计系统与契约类型生成。

M0 只搭建可运行、可检查的壳，不实现 CMS 业务页面，也不连接真实后端接口。

## 约定

- 技术栈：Vue 3 + TypeScript + Vite。
- 类型来源：由 `contracts/openapi.lock.json` 生成，不手写接口类型。M2 接入前端构建时，CI 增加“重新生成类型后 `git diff --exit-code`”的零漂移门禁；M0 的契约覆盖检查只覆盖运行时 path/method，见 `docs/spec.md` 11.7。
- 目录规划：管理端与公开站点在同一工作区的两个应用。
- 区块编辑器按 `GET /api/v1/blocks/schemas` 返回的 JSON Schema 渲染配置表单，不在前端硬编码组件字段。
- 所有管理端写请求必须携带登录响应中的 `X-CSRF-Token`。
- 前端校验仅用于体验，服务端仍会重新校验权限、区块协议与富文本白名单。

开发命令见下方“命令”；当前根目录的 `make check` 不包含前端任务，根 CI 也尚未覆盖 web。

## 目录结构

```text
web/
├── admin/                    # 管理端壳（Vue Router 占位页 + 基础布局）
│   ├── src/views/            # 概览 / 页面占位 / 404
│   └── vite.config.ts
├── site/                     # 公开站点壳（Vite 构建 + 构建期预渲染）
│   ├── scripts/prerender.mjs # 把 SSR 输出写回 dist/index.html
│   └── src/entry-server.ts   # SSG 渲染入口
├── packages/
│   ├── blocks/               # 区块协议：注册表、schema 加载、校验、View/Edit/Unknown 组件
│   ├── ui/                   # 设计令牌 + Button 基础组件
│   └── api-client/           # 契约类型生成脚本与已提交的生成类型
├── eslint.config.js
├── tsconfig.base.json
├── tsconfig.json
├── vitest.config.ts
└── pnpm-workspace.yaml
```

## 环境

- Node.js ≥ 22.12
- pnpm ≥ 10（`packageManager` 固定为 `pnpm@10.29.2`）

## 命令

所有命令在 `web/` 下执行：

| 命令 | 作用 |
| --- | --- |
| `pnpm install` | 安装工作区依赖 |
| `pnpm dev:admin` | 管理端开发服务器（http://localhost:5173） |
| `pnpm dev:site` | 公开站点开发服务器（http://localhost:5174） |
| `pnpm lint` | ESLint（TS + Vue） |
| `pnpm typecheck` | `vue-tsc --noEmit`，覆盖全部应用与包（strict） |
| `pnpm test` | Vitest（jsdom）；无测试的包不会失败 |
| `pnpm build` | 递归构建 admin 与 site；site 产出预渲染静态 HTML |
| `pnpm generate:api` | 从 `contracts/openapi.lock.json` 生成类型 |
| `pnpm check:api` | 校验生成类型与契约锁文件零漂移 |

质量门禁（干净检出后）：

```bash
pnpm install --frozen-lockfile && pnpm lint && pnpm typecheck && pnpm test && pnpm build
```

## 契约类型生成

`packages/api-client/scripts/generate-types.mjs` 读取仓库根 `contracts/openapi.lock.json`：

- 锁文件存在时用 `openapi-typescript` 生成类型到 `src/generated/schema.ts`；当前 main 已包含锁文件，仓库中提交的是真实生成类型。
- 锁文件缺失时打印提示并保留已提交的 stub 类型，退出码 0，保证只有前端改动时 typecheck 与构建仍可用。
- `pnpm check:api` 用于 CI 校验生成结果零漂移（重新生成后 `git diff --exit-code`）。

契约文件位置与生成流程以契约轨道为准；本工作区不修改 `contracts/`。

## 公开站点 SSG 方式

`pnpm --filter @cms/site build` 分两步：

1. Vite 客户端构建生成 `dist/index.html` 与静态资源；
2. Vite SSR 构建 `src/entry-server.ts`，`scripts/prerender.mjs` 用 `vue/server-renderer` 输出替换 `index.html` 中的 `<!--app-html-->`，随后删除临时 SSR 目录。

产物是可直接静态托管的 `dist/index.html`；客户端启动时若检测到预渲染内容则走 hydration。M0 只有单页壳，M3 由发布 Worker 复用同一渲染思路生成整站。

## M0 边界与假设

- 只改动 `web/`；仓库根配置、`contracts/`、`docs/` 与 CI 由其他轨道负责。
- 管理端默认部署在根路径 `/`，生产路径（独立域名或 `/admin/`）待 M2 部署评审。
- 不实现登录、内容 CRUD、导入导出、真实 API 请求或富文本；`Button` 的示例为禁用态。
- 区块包内置 `hero_banner` / `button_link` 样本 schema 仅用于联调；M2 以服务端 `GET /api/v1/blocks/schemas`（API-044）为准。
- 根 CI 已存在但只覆盖后端；web 门禁尚未接入，接入时使用上面的五条命令，契约漂移检查加 `pnpm check:api`。

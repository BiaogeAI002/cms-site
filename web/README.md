# web 前端工作区（M2）

Vue 3 + TypeScript + Vite 的 pnpm workspace：管理端、公开站点、区块协议包、设计系统与契约类型生成。

M2 在 M0 脚手架上实现区块协议 v1、六个内置区块、管理端页面区块编辑器、文章编辑器与媒体库、内容列表与公开站点装配；保存、上传与取数仍使用本地 mock，不连接真实后端接口。

## 约定

- 技术栈：Vue 3 + TypeScript + Vite。
- 类型来源：由 `contracts/openapi.lock.json` 生成，不手写接口类型。M2 接入前端构建时，CI 增加“重新生成类型后 `git diff --exit-code`”的零漂移门禁；M0 的契约覆盖检查只覆盖运行时 path/method，见 `docs/spec.md` 11.7。
- 目录规划：管理端与公开站点在同一工作区的两个应用。
- 区块编辑器按 `GET /api/v1/blocks/schemas` 返回的 JSON Schema 渲染配置表单；M2 先用随包 schema，简单字段由 `SchemaForm` 自动生成，复杂字段由区块 `Edit.vue` 自定义。
- 所有管理端写请求必须携带登录响应中的 `X-CSRF-Token`。
- 前端校验仅用于体验，服务端仍会重新校验权限、区块协议与富文本白名单。

开发命令见下方“命令”；当前根目录的 `make check` 不包含前端任务，根 CI 也尚未覆盖 web。

## 目录结构

```text
web/
├── admin/                    # 管理端：页面、文章、媒体库与内容列表（本地 mock）
│   ├── src/content/          # 文章/媒体/频道/标签类型、校验、mock 仓库与演示数据
│   ├── src/components/       # 媒体选择、富文本片段、SEO 字段等可复用组件
│   ├── src/editor/           # 页面文档操作、校验与 mock 仓库边界
│   ├── src/views/            # 概览 / 页面 / 文章 / 媒体库 / 404
│   └── vite.config.ts
├── site/                     # 公开站点（Vite 构建 + 构建期预渲染 + 区块装配）
│   ├── scripts/prerender.mjs # 按发布快照输出页面、page-data、sitemap、robots 与 redirects
│   ├── src/data/             # 发布快照解析、仓储与公开 API 适配
│   ├── src/pages/            # 频道、文章与 404 页面视图
│   ├── src/ssg/              # 路由、页面数据与站点构建
│   ├── src/seo/              # meta、canonical、OG/Twitter 与 JSON-LD
│   └── src/entry-server.ts   # SSG 渲染入口
├── packages/
│   ├── blocks/               # 区块协议、六个区块、定义注册表、取数接口与降级渲染
│   ├── ui/                   # 设计令牌 + Button 基础组件
│   └── api-client/           # 契约类型生成脚本与已提交的生成类型
├── tests/visual/             # Playwright 区块视觉回归基线
│   └── blocks.spec.ts-snapshots/ # 18 张固定 Chromium/字体基线
├── scripts/changed-coverage.mjs
├── eslint.config.js
├── playwright.config.ts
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
| `pnpm test` | Vitest（jsdom）；找不到测试时非 0 退出（`passWithNoTests: false`） |
| `pnpm test:coverage` | Vitest coverage（v8）；blocks/ui/admin 编辑器/site 纳入同一组全局 90% 阈值，产物在 `coverage/` |
| `pnpm coverage:changed` | 相对 `origin/main` 的变更行覆盖率（读取 `coverage/coverage-final.json`，含 admin 全量/site） |
| `pnpm test:visual` | Playwright 视觉回归（375/768/1440，六个区块） |
| `pnpm ci:web` | 本地串联 lint / typecheck / test / coverage / build / check:api |
| `pnpm test:visual:update` | 更新视觉回归基线 |
| `pnpm build` | 递归构建 admin 与 site；site 使用演示快照（`CMS_SITE_ALLOW_DEMO_SNAPSHOT=true`），仅供本地/CI 验证 |
| `pnpm --filter @cms/site build:release` | 生产站点构建：必须提供 `CMS_SITE_SNAPSHOT`，缺失即失败，不回退演示快照 |
| `pnpm generate:api` | 从 `contracts/openapi.lock.json` 生成类型 |
| `pnpm check:api` | 校验生成类型与契约锁文件零漂移 |

质量门禁（干净检出后）：

```bash
pnpm install --frozen-lockfile && pnpm lint && pnpm typecheck && pnpm test && pnpm build
```

> 该质量门禁中的 `pnpm build` 是 CI 验证构建，使用 `site/fixtures/demo-release.json`；生产发布必须使用 `pnpm --filter @cms/site build:release` 并设置 `CMS_SITE_SNAPSHOT`（见“公开站点 SSG 方式”）。

## M2 区块编辑与装配

- `packages/blocks` 内置六类区块（Hero、富文本、图片、列表、导航、页脚），实例协议为
  `{ id, type, schema_version, config, slots }`。
- 管理端 `/pages/:pageId/edit` 提供区块增删、上下移动、schema 驱动配置表单、实时预览与槽位内子区块的查看/编辑/移除；
  槽位存在非 deprecated 允许类型时可新增子区块。已有区块可切换 type/version：目标只列非 deprecated 版本
  （当前版本若本身 deprecated 仅保留自身用于展示），嵌套区块还受父槽位 `allowed_types` 限制；
  切换时按目标 schema 迁移配置并提示被丢弃字段/槽位。
  保存/加载通过 `admin/src/editor/page-document.ts` 的 `PageDocumentRepository` 边界，
  M2 实现是 localStorage mock，M4 换 API-014 / API-019。
- 未保存修改时，路由离开弹出确认，刷新/关闭页签触发 `beforeunload` 提示；脏状态来自页面区块快照比较。
- 编辑器通过可替换的 `BlockSchemaProvider` 读取 schema：默认随包数据，M4 用
  `createHttpBlockSchemaProvider` 接 API-044/045；加载失败回退到随包 schema 并提示。
- 动态区块（列表）只声明 `dataRequirement`，渲染层用 `BlockDataResolver` 批量解析后按区块 id 注入；
  M2 使用 mock resolver，M4 接公开 API。
- 渲染层校验槽位 `allowed_types`，越界子区块降级；降级事件通过可注入 `BlockDegradationReporter`
  上报（默认 console.warn），供公开端监控采集。
- 未知区块在管理端显示可编辑的安全占位；公开站点输出 `data-cms-degraded-block` 标记并继续渲染其余区块。
- 旧版 `hero_banner@1.0` 的 `button-link` 槽位有兼容定义，`image_media_id` 通过可注入
  `BlockMediaResolver` 解析；无法解析时显示可见占位而不是静默丢弃。

## M2 文章、媒体库与内容列表

- `/articles` 按契约 API-025 的 `channel_id`/`status`/`page`/`page_size` 筛选与分页；
  站点由会话确定，M2 单站点 mock 额外用本地 `site_id` 过滤并在 PR 标注契约缺口。
- `/articles/new` 与 `/articles/:id/edit` 编辑标题、slug、频道、摘要、标签、封面、SEO 与
  结构化富文本片段。保存提交 `revision` 做乐观锁；409 时保留本地修改并提示加载最新修订，
  不自动重试覆盖。草稿可提交审核，待审内容只读；预览与发布属于 M3。
- 富文本编辑器只产生结构化片段（小标题/段落/列表项/引用），序列化为契约 `body_html`；
  片段文本在序列化时转义，mock 仓库再按 spec 9.3 白名单清洗一次。
- `/media` 提供列表、文件名搜索、类型筛选、分页、上传、复制 URL 与删除。上传前读取文件头
  （magic number）预检并提示声明类型不一致；仓库层再次校验（模拟 API-040 的 413/415/422）。
- 媒体删除前检查引用表；被页面/文章引用的媒体显示来源并禁用删除，仓库层仍以 409 兜底。
- 文章、媒体与页面的仓库边界均可注入，M4 用 `@cms/api-client` 契约类型实现 HTTP 版本后
  视图无需改动。演示数据包含五种内容状态、图片/PDF 与引用关系。

## 覆盖率口径

`vitest.config.ts` 的 90% line/branch/function/statement 阈值是**全局聚合**（blocks、ui、admin 全量源码、site 一起计算），
不是按目录分别设阈值；`pnpm coverage:changed` 则逐文件统计相对基线的可执行变更行（目标包含
`web/admin/src`）。当前全局 lines 98%+、branches 91%+；admin 模板的防御性分支会拉低该目录的单独 branch 值，
改动行覆盖率仍按文件统计。若 CI 需要按目录阈值，应在 CI lane 单独约定。

## 视觉回归

视觉回归固定使用 `@playwright/test@1.65.2` 自带的 Chromium（`159.0.8154.6`，revision 1255），
不使用系统 Chrome；`playwright.config.ts` 固定 `deviceScaleFactor: 1`、viewport、`reducedMotion: 'reduce'`、
`animations: 'disabled'`、`caret: 'hide'`，截图只做逐像素比较。公开站点字体来自
`site/public/fonts/noto-sans-sc-{regular,bold}.woff2`（Noto Sans SC 子集，OFL 1.1，许可证同目录），
测试在 `document.fonts.ready` 后截图；`blocks.spec.ts` 还用 `addInitScript` 固定 `Date.now` / `Math.random`。

```bash
pnpm install --frozen-lockfile
pnpm test:visual:install   # playwright install chromium-headless-shell（CI 安装完整 chromium）
pnpm test:visual           # 校验
pnpm test:visual:update    # 更新基线；必须使用与 CI 相同的 Playwright 版本
```

基线位于 `tests/visual/blocks.spec.ts-snapshots/`，覆盖导航、Hero、富文本、图片、列表、页脚
× 375/768/1440，共 18 张。CI（main 的 web job）执行 `playwright install --with-deps chromium chrome`
后运行 `pnpm test:visual`；更新基线需使用同一 Playwright/Chromium 版本，不能用系统 Chrome。

## 契约类型生成

`packages/api-client/scripts/generate-types.mjs` 读取仓库根 `contracts/openapi.lock.json`：

- 锁文件存在时用 `openapi-typescript` 生成类型到 `src/generated/schema.ts`；当前 main 已包含锁文件，仓库中提交的是真实生成类型。
- 锁文件缺失时打印提示并保留已提交的 stub 类型，退出码 0，保证只有前端改动时 typecheck 与构建仍可用。
- `pnpm check:api` 用于 CI 校验生成结果零漂移（重新生成后 `git diff --exit-code`）。

契约文件位置与生成流程以契约轨道为准；本工作区不修改 `contracts/`。

## 公开站点 SSG 方式

公开站点提供两条构建路径，发布时必须使用严格路径：

| 脚本 | 行为 | 用途 |
| --- | --- | --- |
| `build` | 客户端与 SSR 构建都设置 `CMS_SITE_ALLOW_DEMO_SNAPSHOT=true`；未配置 `CMS_SITE_SNAPSHOT` 时读取 `fixtures/demo-release.json` | 本地开发与 CI 验证；**不得用于生产发布** |
| `build:release` | 不设置演示放行开关；读取 `CMS_SITE_SNAPSHOT`，缺失或不可读时以非 0 退出，不回退演示快照 | 生产/发布构建 |

两条路径都执行：

1. Vite 客户端构建生成 `dist/index.html` 与静态资源；
2. Vite SSR 构建 `src/entry-server.ts`；
3. `scripts/prerender.mjs` 按发布快照逐路由写出 `index.html`、`page-data.json`、`404.html`、`sitemap.xml`、`robots.txt` 与 `redirects.json`，随后删除临时 SSR 目录并校验产物（缺文件、空文件、localhost 地址等都会让构建失败）。

生产构建在 `web/` 下执行：

```bash
rm -rf site/dist  # build:release 不会在失败时清理旧产物
CMS_SITE_SNAPSHOT=/path/to/release-snapshot.json \
CMS_SITE_BASE_URL=https://www.example.com \
  pnpm --filter @cms/site build:release
```

`CMS_SITE_SNAPSHOT` 必须指向该发布批次导出的快照（结构同 `fixtures/demo-release.json`，`items` 只含已发布内容）；相对路径按脚本工作目录 `web/site` 解析，建议使用绝对路径。生产构建不得设置 `CMS_SITE_ALLOW_DEMO_SNAPSHOT=true`。`web/package.json` 没有聚合的 `build:release` 别名，`pnpm build` 始终走演示快照。产物可直接静态托管，客户端启动时对预渲染内容做 hydration。

`build:release` 不会在失败时清理已有 `dist`：缺少快照时会在配置加载阶段退出，旧产物原样保留；快照 JSON 非法或结构校验失败时，Vite 构建已经完成，`dist` 会残留部分产物。因此构建前必须清理 `dist`（或在干净工作区构建），且只上传本次成功构建的产物。

## 公开站点构建与公开 API 模式（M4）

- 整站 SSG 使用发布快照：`CMS_SITE_SNAPSHOT=<content.json> pnpm --filter @cms/site build:release`。
  `build:release` 缺少快照会直接失败；`pnpm build` 仅用于演示/CI，脚本显式设置
  `CMS_SITE_ALLOW_DEMO_SNAPSHOT=true` 后才使用内置演示快照。
- **公开 API 模式为实验性**：设置 `CMS_PUBLIC_API_BASE_URL` 后走 `/public/v1/*` 仓储，仅适用于
  小站点或动态/按需页面，不用于整站 SSG：
  - 后端 `public_rate_limit` 默认 **120 次/分钟**；逐路由构建 500 页级站点会触发 429。
    构建专用 token 或限流豁免列入 M5 跟进。
  - API 模式的路由来源是 `/public/v1/sitemap`，而 sitemap 已排除 noindex 内容，因此 noindex
    页面/文章不会进入 SSG 产物；需要构建 noindex 页面时必须使用 content.json 快照。
    补充 noindex 路由来源列入 M5 跟进。
- 构建期 sitemap 校验：provided sitemap 必须与可索引内容路由一致；sitemap 出现 noindex 条目会被
  拒绝，缺失可索引条目会让构建失败。

## M2 边界与假设

- 只改动 `web/`；仓库根配置、`contracts/`、`docs/` 与 CI 由其他轨道负责。
- 管理端默认部署在根路径 `/`，生产路径（独立域名或 `/admin/`）待部署评审。
- 不实现登录、真实 API 请求或发布/预览；页面、文章、媒体与列表数据都走本地 mock。
- 文章编辑器的结构化富文本只覆盖小标题/段落/无序列表/引用与换行；加载到图片、表格、内联格式等
  无法无损表达的内容时，界面显示“保存将丢失”警告，用户必须明确确认后才能保存，或取消返回列表。
- 媒体上传在 M2 只保留当前会话内容（种子媒体与引用关系随演示数据加载），不做真实对象存储；
  上传后的 `Media.url` 是会话级 object URL，复制 URL 仅用于 M2 演示，M4 必须改用服务端持久媒体地址。
- 页面编辑器的图片区块尚未同步 `MediaReferenceStore`：删除保护目前覆盖种子页面引用与文章封面；
  页面换图/移除的动态引用要等 M4 服务端删除前全量扫描或页面仓库接入同一引用表。
- mock 仓库只检查文章之间的 slug 唯一性，且不模拟空摘要按正文自动生成；页面与文章共享命名空间、
  摘要生成均由 M4 服务端负责。
- 区块 schema 随包发布；M4 接入 `GET /api/v1/blocks/schemas`（API-044）后以其为准，前端定义仍需存在对应 type@version 的 View/Edit 才能渲染。
- 区块级富文本使用结构化片段（段落/小标题/列表项），不保存任意 HTML；文章正文的 HTML 白名单清洗仍由服务端负责。
- 根 CI 已包含 web job（PR #7 合入 `0f10ed4`），依次执行 frozen install、lint、typecheck、test、
  `test:coverage`、`coverage:changed`、build、`test:visual` 与 `check:api`；本地 `pnpm ci:web` 与这些命令保持一致。
- `coverage:changed` 默认基线为 `CI_BASE_SHA`、`GITHUB_BASE_REF` 或 `origin/main`；CI 使用 `fetch-depth: 0`，
  脚本在 remote-tracking 缺失时会尝试 `git fetch origin main`。覆盖率产物为 `web/coverage/coverage-final.json`、
  `coverage-summary.json`、`lcov.info` 与 HTML 报告。
- `packages/api-client` 没有单元测试，由 `pnpm check:api` 的契约零漂移检查覆盖；其余 package 均有测试。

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
│   ├── scripts/build-fonts.py    # 按真实内容生成 Noto Sans SC 子集（OFL）
│   ├── scripts/font-coverage.mjs # 构建期校验可见文本字形覆盖
│   ├── scripts/serve-dist.mjs    # 视觉回归用的 dist 静态服务器
│   ├── scripts/release-manifest.mjs # M3 manifest 与 page-data/HTML 一致性校验
│   ├── src/data/             # 发布快照解析、仓储与公开 API 适配
│   ├── src/pages/            # 频道、文章与 404 页面视图
│   ├── src/ssg/              # 路由、页面数据与站点构建
│   ├── src/seo/              # meta、canonical、OG/Twitter 与 JSON-LD
│   └── src/entry-server.ts   # SSG 渲染入口
├── packages/
│   ├── blocks/               # 区块协议、六个区块、定义注册表、取数接口与降级渲染
│   ├── ui/                   # 设计令牌 + Button 基础组件
│   └── api-client/           # 契约类型生成脚本与已提交的生成类型
├── tests/visual/             # Playwright 视觉回归基线（对 site/dist 构建产物）
│   ├── blocks.spec.ts-snapshots/ # 18 张区块基线
│   └── pages.spec.ts-snapshots/  # 9 张页面基线（首页/文章/频道 × 375/768/1440）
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
| `pnpm test:visual` | 构建 `site/dist` 后做 Playwright 视觉回归（375/768/1440，六个区块 + 三种页面） |
| `pnpm ci:web` | 本地串联 lint / typecheck / test / coverage / build / check:api |
| `pnpm test:visual:update` | 更新视觉回归基线（需先构建，命令会自动构建） |
| `pnpm --filter @cms/site verify:release-manifest --manifest <manifest.json> --dist <dist>` | 校验 M3 manifest 与构建产物的路径/kind/完整性 |
| `cd site && python3 scripts/build-fonts.py` | 按当前内容重新生成 Noto Sans SC 子集（需 fonttools[woff]） |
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

## 视觉回归（构建产物）

视觉回归固定使用 `@playwright/test@1.65.2` 自带的 Chromium（`159.0.8154.6`，revision 1255），
不使用系统 Chrome。测试不再访问 dev server，而是先执行 `pnpm --filter @cms/site build`
（演示快照），由 `site/scripts/serve-dist.mjs` 托管 `site/dist`：截图覆盖 SSR HTML、
`page-data.json`、生产 CSS 与内置字体，且 `/about` 这类无尾斜杠路径按 Nginx
`try_files $uri $uri/index.html` 规则解析，避免 Vite preview 回退到首页。

`playwright.config.ts` 固定 `deviceScaleFactor: 1`、viewport、`colorScheme: light`、
`forcedColors: none`、`reducedMotion: 'reduce'`、`animations: 'disabled'`、`caret: 'hide'`；
测试在 `page.goto` 后等待 `networkidle` 与 `document.fonts.ready`，并用 `addInitScript`
固定 `Date.now` / `Math.random`。截图只做逐像素比较（`maxDiffPixelRatio: 0`）。

```bash
pnpm install --frozen-lockfile
pnpm test:visual:install   # playwright install chromium-headless-shell（CI 安装完整 chromium）
pnpm test:visual           # 构建 dist + 静态服务器 + 校验 27 张基线
pnpm test:visual:stable    # 连续两次完整视觉回归（每次都会重建 dist）
pnpm test:visual:update    # 更新基线；必须使用与 CI 相同的 Playwright 版本
```

基线覆盖六个区块 × 375/768/1440（18 张）与首页/文章/频道 × 375/768/1440（9 张），共 27 张。
CI（main 的 web job）执行 `playwright install --with-deps chromium` 后运行
`pnpm test:visual`；更新基线需使用同一 Playwright/Chromium 版本，不能用系统 Chrome。
“连续两次稳定”的口径是：更新基线后在干净 `site/dist`（每次 `test:visual` 都会先重建）
连续执行两次完整回归且 27 张全部逐像素通过；本地用 `pnpm test:visual:stable` 执行，
CI 仍只跑一次 `pnpm test:visual`。

### 字体子集与字形覆盖

- `site/public/fonts/noto-sans-sc-regular.woff2` 与 `noto-sans-sc-bold.woff2` 由
  `site/scripts/build-fonts.py` 从系统 Noto Sans CJK SC（OFL 1.1）按真实内容生成；
  当前各约 **178 KiB / 181 KiB**（800 个码位：509 个内容/文案字符 + ASCII/中英文标点基线集合）。
  许可证见 `site/public/fonts/OFL.txt`。
- 生成输入：`site/fixtures/demo-release.json` 全部字符串 + 已构建 `site/dist` 的可见文本
  （HTML 文本节点与 page-data 字符串）+ `site/src` 与区块/共享组件 `View.vue` 的模板/字符串
  字面量（覆盖空列表、空页面等 demo 未触发的文案）；不扫描注释与测试文件。
- **构建期门禁**：`prerender.mjs` 在写完产物后调用 `scripts/font-coverage.mjs`，读取
  dist/fonts 下两个字重的 cmap，逐一校验所有可见文本字符；任何缺字让构建失败并提示
  重新执行 `python3 scripts/build-fonts.py`。发布快照新增字符时同样必须重新生成子集。
- 子集化只依赖 `fonttools[woff]`（含 brotli），不进入 `pnpm ci:web`；CI 使用已提交的
  woff2 与 `font-coverage.mjs` 的构建期校验。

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

## 公开站点构建与公开 API 模式（M4/M5）

- 整站 SSG 使用发布快照：`CMS_SITE_SNAPSHOT=<content.json> pnpm --filter @cms/site build:release`。
  `build:release` 缺少快照会直接失败；`pnpm build` 仅用于演示/CI，脚本显式设置
  `CMS_SITE_ALLOW_DEMO_SNAPSHOT=true` 后才使用内置演示快照。
- **公开 API 模式仍为实验性**：设置 `CMS_PUBLIC_API_BASE_URL` 后走 `/public/v1/*` 仓储，仅适用于
  小站点或动态/按需页面，不用于整站 SSG：
  - 后端 `public_rate_limit` 默认 **120 次/分钟**（按客户端 IP），且当前**没有**构建 token
    校验或限流豁免；逐路由构建 500 页级站点会触发 429。构建专用 token 与限流豁免仍是
    **M5/后端跟进项**，前端不伪造该能力。
  - **生产护栏**：`vite build` 检测到 `CMS_PUBLIC_API_BASE_URL` 时，必须同时显式提供
    `CMS_PUBLIC_API_ALLOW_PRODUCTION=true` 或 `CMS_PUBLIC_API_BUILD_TOKEN`，否则在配置
    加载阶段直接失败（非 0），错误信息说明限流原因、快照模式替代方案与 opt-in 方式。
    `CMS_PUBLIC_API_BUILD_TOKEN` 只是操作性 opt-in，后端尚未校验该 token，不会真正豁免限流；
    上线前必须由后端补齐。开发服务器（`vite serve`）不受该护栏限制。
  - 生产构建即使启用 API 模式，仍必须提供 `CMS_SITE_SNAPSHOT` 通过既有的快照 fail-fast
    （配置层先校验 API 护栏，再校验快照）。两者职责不同：`CMS_SITE_SNAPSHOT` 是
    `build:release` 的构建输入与失败语义，API 模式只替换渲染期的取数仓储，不能替代快照；
    若要支持“纯 API、无快照”的构建，需要新增独立构建命令并重新定义路由/失败语义，属后续项。
  - 实现：`site/src/config/public-api-mode.ts`；测试：
    `site/src/__tests__/public-api-mode.test.ts` 与 `public-api-mode-config.test.ts`
    （覆盖 fail-fast、opt-in 与 token 路径）。
- **路由来源与 noindex 策略**：
  - 快照模式（`content.json`）：构建**全部已发布内容，包括 `seo.noindex=true`** 的页面/文章；
    sitemap 与 `listIndexableContentPaths()` 只包含可索引内容，`noindex` 页面仍可通过详情
    路由访问且输出 `noindex,follow`。测试：`ssg.test.ts` 的“快照模式构建全部已发布内容”。
  - API 模式：路由来源是 `/public/v1/sitemap`，后端 sitemap 已排除 noindex 内容，因此
    `listRoutes()` 不包含 noindex 页面/文章；但详情端点仍可按 slug 取到它们（不进入 SSG）。
    测试：`public-api-repository.test.ts` 的“API 模式路由来自 sitemap”。
  - 若未来必须在 API 模式构建 noindex 页面，需要**新增路由来源端点或改回 content.json
    快照**；这属于 M5/后续后端契约缺口，前端不在 sitemap 之外猜测路由。
- 构建期 sitemap 校验：provided sitemap 必须与可索引内容路由一致；sitemap 出现 noindex 条目会被
  拒绝，缺失可索引条目会让构建失败。

## M3 manifest.json 与 page-data.json 消费约定

M3 Worker 的 `SimpleTemplateRenderer` 产出 `manifest.json`，结构为
`{release_id, items:[{resource_type, resource_id, revision_id, path}]}`；`items` 与
`release_items` 冻结快照一一对应，`path` 是站点内规范化路径。前端约定：

| 产物 | 路径 | 约定 |
| --- | --- | --- |
| HTML | `index.html`（`/`）或 `<path>/index.html` | 每个 manifest item 必须有；在 `release_artifacts` 中登记为 `artifact_type=html` |
| page-data | `/page-data.json` 或 `<path>/page-data.json` | 由 `web/site` 预渲染写出，内容为 `PageRenderData`（`kind/path/title/blocks/data`，文章/频道页另有 `article/channel/articles`）；`path` 必须等于 manifest 的 `path`，`kind` 必须与 `resource_type` 对应（page+`/`→home、page→page、article→article） |
| manifest | `manifest.json` | 自身在 `release_artifacts` 中登记为 `artifact_type=manifest`，是部署前路径清单的事实来源 |
| 频道页 | `<channel.path>/index.html` + page-data | 由站点 `channels` 派生，不属于 `release_items`/manifest，允许作为额外产物存在，但**必须同时具备 HTML 与 page-data** |
| sitemap/robots/redirects | 根目录 | M3 登记为 `sitemap`/`robots`/`redirects`；后两者在 `docs/data-model.md` 的枚举中尚未列出，属 M3 文档缺口 |

校验器（部署前必须执行）：

```bash
pnpm --filter @cms/site verify:release-manifest --manifest dist/manifest.json --dist dist
```

失败条件：manifest 条目缺少 HTML 或 page-data、page-data 的 `path` 与 manifest 不符、
`kind` 与 `resource_type` 不符、manifest 之外出现普通页面 page-data **或残留 HTML**
（含没有 page-data 的旧 `index.html` / 非路由 `.html`）、频道页缺少 HTML、重复路径、
manifest 字段缺失/路径非法。根目录 `404.html` 是错误页，不参与内容路由校验。
校验器会扫描 dist 中全部 `page-data.json` 与 `.html`，因此 manifest 外的残留 HTML 也会失败；
它不修改 M3 产物；`page-data.json` 目前不是 M3 渲染器
产物，也未被 `release_artifacts` 的 `artifact_type` 枚举覆盖，部署层需将其作为构建产物登记
（建议新增 `page-data` 类型或扩展 M3 manifest），这是 M5/后续契约缺口。测试：
`site/scripts/__tests__/release-manifest.test.mjs`。

## 管理端安全响应头（AC-SEC-19 / AC-SEC-20）

管理端构建（`pnpm --filter @cms/admin build`）由 `admin/vite.config.ts` 的
`adminSecurityHeaders()` 做两件事：在 `index.html` 注入 CSP meta，并按
`admin/src/security-headers.ts` 的同一组常量生成 `dist/_headers`（静态托管响应头）。
`_headers` 不再以源码文件提交，避免响应头与构建期 meta 各存一份策略。

```text
default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline';
img-src 'self' https://media.example.com data: blob:; font-src 'self'; connect-src 'self';
object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'
```

- `img-src` 只允许当前站点、显式配置的媒体域，以及本地预览例外 `data:`/`blob:`。
  媒体库、选图弹窗与文章封面渲染后端按 `CMS_MEDIA_BASE_URL` 返回的图片，生产必须
  放行实际媒体域：构建时用 `CMS_ADMIN_MEDIA_ORIGIN` 配置（默认示例域
  `https://media.example.com`，只取 origin；媒体与页面同域时配置为页面 origin）。构建期
  只接受合法 https origin：拒绝通配符、`;`/`,` 分隔符、百分号编码、空白以及用户名/密码，
  避免把分隔符或凭据拼进 CSP 指令；校验失败会直接终止构建。默认值同时写入 README 的
  Nginx 示例，部署时一并替换。
- **本地预览例外**：媒体库上传后在当前会话用 object URL 展示缩略图
  （`MediaLibraryView` / `MediaPickerDialog` / `ArticleEditorView` 共用 `media.url`，
  mock 仓库通过 `URL.createObjectURL` 生成），没有服务端可回读地址，因此保留
  `data:`/`blob:` 本地预览例外（当前上传预览使用 `blob:`）。该例外需安全复核确认，
  不得在此基础上放开 `https:`、`*` 或域名通配；M4 接入服务端媒体地址后应评估移除。
- 不得把 `img-src` 放宽成 `https:`、`*` 或域名通配；确实需要新的图片来源时，在
  `ADMIN_MEDIA_ORIGIN` 中显式配置，并同步测试与 Nginx 片段。

### CSP 来源与优先级

| 来源 | 承载内容 | 生效方式 |
| --- | --- | --- |
| 托管层响应头（`dist/_headers` 或 Nginx `add_header`） | 完整 CSP 与 HSTS、`Permissions-Policy`、`X-Content-Type-Options`、`Referrer-Policy`、`X-Frame-Options` | **权威来源**，浏览器强制执行 |
| 构建期 `<meta http-equiv="Content-Security-Policy">` | 同一份 CSP 字符串 | 纵深防御，浏览器同样强制执行 |

- 同一页面同时收到 meta 与响应头 CSP 时，浏览器会逐条执行两份策略（取交集），
  不会用一份覆盖另一份；因此两处必须逐字一致。策略只在
  `admin/src/security-headers.ts::ADMIN_CONTENT_SECURITY_POLICY` 维护，`_headers`
  由构建生成，`admin/src/security-headers.test.ts` 断言 meta、`_headers` 与 README
  的 Nginx 示例一致。
- 响应头是权威来源：`frame-ancestors`、HSTS、`Permissions-Policy`、
  `X-Content-Type-Options`、`Referrer-Policy`、`X-Frame-Options` 无法通过 meta 生效
  （meta 中的 `frame-ancestors` 会被浏览器忽略），只能由托管层输出。
- 若 CDN 与源站同时追加 CSP，浏览器同样按交集执行；CDN 不得维护第二份不同策略，
  也不得剥离源站安全头。
- 安全头基线：`Strict-Transport-Security: max-age=31536000; includeSubDomains`、
  `Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=()`、
  `X-Content-Type-Options: nosniff`、`Referrer-Policy: strict-origin-when-cross-origin`、
  `X-Frame-Options: DENY` 与 CSP。
- 若管理 API 部署在独立域名，托管层 `connect-src` 需追加该 origin；当前 CORS 白名单由后端
  `CMS_ALLOWED_ORIGINS` 控制。
- 缓存：管理端 HTML 入口 `Cache-Control: no-store`（避免旧壳引用已删除 chunk），
  `/assets/*` 为 `public, max-age=31536000, immutable`；管理 API 的 `no-store` 由后端按
  spec 10.1 输出，前端不可覆盖。

Nginx 示例（部署层落地，仓库不修改 Nginx 配置）。`add_header` **不会从上层 location
继承**：只要某个 location 自己定义了 `add_header`，就必须在该 location 重复全部安全头
（或抽到 `include` 片段）。以下片段与默认媒体域下的 `ADMIN_CONTENT_SECURITY_POLICY`
逐字一致（测试断言）；若构建覆盖了 `CMS_ADMIN_MEDIA_ORIGIN`，需同步替换片段中的媒体域。
两个 location 都复用同一片段，避免 `/admin/assets/*` 丢失 nosniff/HSTS/CSP：

```nginx
# /etc/nginx/snippets/cms-admin-security-headers.conf（可选，供 include 复用）
add_header X-Content-Type-Options "nosniff" always;
add_header Referrer-Policy "strict-origin-when-cross-origin" always;
add_header X-Frame-Options "DENY" always;
add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;
add_header Permissions-Policy "camera=(), microphone=(), geolocation=(), payment=()" always;
add_header Content-Security-Policy "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' https://media.example.com data: blob:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'" always;

location = /admin/index.html {
  add_header Cache-Control "no-store" always;
  include /etc/nginx/snippets/cms-admin-security-headers.conf;
}
location /admin/assets/ {
  add_header Cache-Control "public, max-age=31536000, immutable" always;
  include /etc/nginx/snippets/cms-admin-security-headers.conf;
}
```

测试：`admin/src/security-headers.test.ts` 断言 CSP 常量（显式媒体域、`data:`/`blob:`
仅出现在 img-src 例外、`script-src` 无 unsafe）、媒体域配置解析、构建注入的 meta 与常量
逐字一致、构建生成的 `_headers` 两个规则块（`/*` 与 `/assets/*`）均含全套安全头、
README 的 Nginx 片段与默认常量一致，并校验 CSP 来源优先级说明存在。

## M2 边界与假设

- 只改动 `web/`；仓库根配置、`contracts/`、`docs/` 与 CI 由其他轨道负责。
- 管理端默认部署在根路径 `/`，生产路径（独立域名或 `/admin/`）待部署评审。
- 不实现登录、真实 API 请求或发布/预览；页面、文章、媒体与列表数据都走本地 mock。
- 文章编辑器的结构化富文本只覆盖小标题/段落/无序列表/引用与换行；加载到图片、表格、内联格式等
  无法无损表达的内容时，界面显示“保存将丢失”警告，用户必须明确确认后才能保存，或取消返回列表。
- 媒体上传在 M2 只保留当前会话内容（种子媒体与引用关系随演示数据加载），不做真实对象存储；
  上传后的 `Media.url` 是会话级 object URL，复制 URL 仅用于 M2 演示，M4 必须改用服务端持久
  媒体地址。管理端 CSP 为此保留 `data:`/`blob:` 本地预览例外（见“管理端安全响应头”），
  接入服务端媒体域后应评估移除。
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

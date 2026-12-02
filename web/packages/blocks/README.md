# @cms/blocks

区块协议前端实现：`type@version` 注册表、schema 校验、六个内置区块、页面级取数与两端未知区块降级。

## 协议约束（来自 `docs/spec.md` 第 6 章）

- 区块实例结构：`{ id, type, schema_version, config, slots }`；页面保存时是有序区块数组。
- 注册表键为 `type@version`；已发布版本只追加、不覆盖，`deprecated` 版本仍可读取、渲染与编辑。
- 新建区块只使用每种类型最新的非 deprecated 版本；`latest(type)` 负责选择。
- `config` 由对应版本的 `config_schema` 约束；首版禁止自定义 HTML/JS，也不允许 `javascript:`/`data:` 链接。
- 单页区块 ≤ 200、单槽位 ≤ 50、嵌套深度 ≤ 5；渲染器遇到超深数据会停止递归并降级。
- 前端校验只用于体验，保存时服务端会重新校验。

## 内置区块（v1）

| type | version | config 摘要 | dataRequirement |
| --- | --- | --- | --- |
| `hero_banner` | `1.1` | 标题、副标题、背景图/替代文本、对齐、CTA | null |
| `hero_banner` | `1.0` | M0 遗留 schema（deprecated）；`image_media_id` 走媒体解析器，actions 槽位引用 button_link | null |
| `button_link` | `1.0` | 兼容类型（deprecated）：label/href/variant，只用于旧 actions 槽位渲染 | null |
| `rich_text` | `1.0` | 结构化段落/小标题/列表项，不保存任意 HTML | null |
| `image` | `1.0` | src、alt、caption、href | null |
| `list` | `1.0` | 标题、布局、空状态 | `collection: articles`, limit 6 |
| `navigation` | `1.0` | 品牌、无障碍名称、链接数组 | null |
| `footer` | `1.0` | 版权文案、链接数组 | null |

六个可新建区块目录包含 `schema.json`（config JSON Schema）、`View.vue`、`Edit.vue`、`index.ts`（定义），
测试位于 `src/__tests__/blocks/`；兼容类型 `button_link` 复用 `builtin-schemas.ts` 中的 M0 schema。`Edit.vue` 用 `SchemaForm` 根据 schema 生成简单字段，
数组/对象等复杂字段由区块自定义编辑器处理。

## 渲染与降级

```ts
import {
  BlockRenderer,
  defaultBlockDefinitions,
  resolvePageBlockData,
  createMockBlockDataResolver,
} from '@cms/blocks'
```

- `BlockRenderer` 按 `type@version` 找定义并渲染 `View`，向 View 传 `{ block, config, data }`。
- 未知类型/版本、缺少标识、嵌套超深、子区块不在槽位 `allowed_types` 内：管理端（`mode="admin"`）
  渲染可见占位；公开站点（`mode="site"`）输出带 `data-cms-degraded-block` 的隐藏标记，页面其余区块继续渲染。
- 降级事件通过 `degradationReporter` 上报（默认 `consoleBlockDegradationReporter`，输出 warning），
  生产环境可注入 metrics 实现以满足 AC-033。
- `hero_banner@1.0` 的 `image_media_id` 通过 `mediaResolver`（`BlockMediaResolver.resolveImageUrl`）
  还原为图片 URL；无法解析时渲染可见占位，不静默丢弃。M2 提供 `createMockMediaResolver`。
- 动态区块只声明 `dataRequirement`。`resolvePageBlockData(blocks, registry, resolver)` 收集整页请求并
  一次批量解析，结果按区块 id 注入；M2 提供 `createMockBlockDataResolver`，M4 替换为公开 API 实现。
- `validateBlockTree` 在保存/渲染前检查单页 ≤200、单槽位 ≤50、嵌套 ≤5、id 唯一、slots 声明与
  `allowed_types`；`validateBlockConfig` 同时支持 minItems / maxItems / uniqueItems。

## 注册表

- `BlockDefinitionRegistry`：`register` / `registerAll` / `get` / `has` / `list` / `latest`。
- `BlockRegistry`：只管理 schema，保留给 schema 查询与服务端 schema 合并。
- `defaultBlockDefinitions` 是随包发布的内置定义；`defaultBlockRegistry` 是同一批 schema 的注册表。

## 质量命令（在 `web/` 下执行）

```bash
pnpm test                 # 全部单测
pnpm test:coverage        # blocks + ui + admin 编辑器 + site 覆盖率，阈值 line/branch/function/statement ≥90
pnpm coverage:changed     # 相对 origin/main 的变更行覆盖率（含 admin/site），阈值 90
```

# @cms/blocks

区块协议前端骨架：类型注册表、schema 加载、配置校验、View/Edit 占位组件与未知区块降级。

## 协议约束（来自 `docs/spec.md` 第 6 章）

- 区块实例结构：`{ id, type, schema_version, config, slots }`。
- 注册表键为 `type@version`；已发布版本只追加、不覆盖，`deprecated` 版本仍可读取与渲染。
- `config` 由对应版本的 `config_schema` 约束；首版禁止自定义 HTML/JS，也不允许 `javascript:` 链接。
- 单页区块 ≤ 200、单槽位 ≤ 50、嵌套深度 ≤ 5；渲染器遇到超深数据会停止递归并降级。
- 前端校验只用于体验，保存时服务端会重新校验。

## 公开 API

```ts
import {
  BlockRegistry,
  BUILTIN_BLOCK_SCHEMAS,
  BlockRenderer,
  BlockView,
  BlockEdit,
  UnknownBlock,
  createHttpSchemaSource,
  loadSchemas,
  validateBlockConfig,
} from '@cms/blocks'
```

- `BlockRegistry`：`register` / `registerAll` / `get(type, version)` / `has` / `list(filter)` / `latest(type)`。
- `createStaticSchemaSource` / `createHttpSchemaSource` + `loadSchemas`：加载 `{ items: BlockSchema[] }` 并注册；HTTP 源留给 M2 对接 `GET /api/v1/blocks/schemas`（API-044）。
- `validateBlockConfig(schema, config)`：JSON Schema 常用关键字子集校验 + 脚本内容拦截。
- `BlockRenderer`：按注册表渲染；未知类型、缺字段、超深嵌套时渲染 `UnknownBlock`，不崩溃、不白屏。
- `BlockView` / `BlockEdit`：M0 占位；M2 按注册表映射正式渲染与编辑组件。

## 测试

在 `web/` 根目录执行 `pnpm test`。覆盖注册表注册/查询/列表、重复版本拒绝、schema 加载、配置校验与未知区块降级。

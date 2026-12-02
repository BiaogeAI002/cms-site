import type { BlockDefinition, BlockSchema } from '../../types'
import ListEdit from './Edit.vue'
import ListView from './View.vue'
import configSchema from './schema.json'

export const listSchema: BlockSchema = {
  type: 'list',
  schema_version: '1.0',
  title: '列表',
  description: '按取数声明展示文章或媒体条目，区块本身不发起请求。',
  category: 'content',
  config_schema: configSchema as Readonly<Record<string, unknown>>,
  slots: [],
  // 列表只声明需要什么数据；渲染层批量解析后按区块 id 注入，M4 换成公开 API。
  dataRequirement: { source: 'collection', collection: 'articles', limit: 6 },
  deprecated: false,
}

export const listBlock: BlockDefinition = {
  type: 'list',
  version: '1.0',
  defaults: {
    title: '最新动态',
    layout: 'grid',
    empty_text: '内容正在准备中。',
  },
  // 取数声明与 schema 保持同一来源，M4 用 API-044 覆盖 schema 时也不会脱节。
  dataRequirement: listSchema.dataRequirement,
  schema: listSchema,
  view: ListView,
  edit: ListEdit,
}

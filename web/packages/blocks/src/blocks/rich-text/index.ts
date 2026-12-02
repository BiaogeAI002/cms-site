import type { BlockDefinition, BlockSchema } from '../../types'
import RichTextEdit from './Edit.vue'
import RichTextView from './View.vue'
import configSchema from './schema.json'

/**
 * 区块级富文本只保存结构化片段，不保存任意 HTML。
 * 这样即使数据来自历史页面，也不会在区块 config 里执行脚本（spec 6.3）；
 * 文章正文的 HTML 白名单清洗仍由服务端负责。
 */
export const richTextSchema: BlockSchema = {
  type: 'rich_text',
  schema_version: '1.0',
  title: '富文本',
  description: '由段落、小标题与列表项组成的结构化正文。',
  category: 'content',
  config_schema: configSchema as Readonly<Record<string, unknown>>,
  slots: [],
  dataRequirement: null,
  deprecated: false,
}

export const richTextBlock: BlockDefinition = {
  type: 'rich_text',
  version: '1.0',
  defaults: {
    blocks: [{ kind: 'paragraph', text: '在这里撰写正文内容。' }],
  },
  dataRequirement: null,
  schema: richTextSchema,
  view: RichTextView,
  edit: RichTextEdit,
}

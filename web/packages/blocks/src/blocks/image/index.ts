import type { BlockDefinition, BlockSchema } from '../../types'
import ImageEdit from './Edit.vue'
import ImageView from './View.vue'
import configSchema from './schema.json'

export const imageSchema: BlockSchema = {
  type: 'image',
  schema_version: '1.0',
  title: '图片',
  description: '带替代文本与可选图注的单张图片。',
  category: 'media',
  config_schema: configSchema as Readonly<Record<string, unknown>>,
  slots: [],
  dataRequirement: null,
  deprecated: false,
}

export const imageBlock: BlockDefinition = {
  type: 'image',
  version: '1.0',
  defaults: {
    src: '/media/placeholder.svg',
    alt: '示例图片',
    caption: '',
    href: '',
  },
  dataRequirement: null,
  schema: imageSchema,
  view: ImageView,
  edit: ImageEdit,
}

import type { BlockDefinition, BlockSchema } from '../../types'
import FooterEdit from './Edit.vue'
import FooterView from './View.vue'
import configSchema from './schema.json'

export const footerSchema: BlockSchema = {
  type: 'footer',
  schema_version: '1.0',
  title: '页脚',
  description: '版权信息与页脚链接。',
  category: 'layout',
  config_schema: configSchema as Readonly<Record<string, unknown>>,
  slots: [],
  dataRequirement: null,
  deprecated: false,
}

export const footerBlock: BlockDefinition = {
  type: 'footer',
  version: '1.0',
  defaults: {
    copyright: '© 2026 澄明科技',
    links: [
      { label: '隐私政策', href: '/privacy' },
      { label: '联系我们', href: '/contact' },
    ],
  },
  dataRequirement: null,
  schema: footerSchema,
  view: FooterView,
  edit: FooterEdit,
}

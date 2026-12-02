import type { BlockDefinition, BlockSchema } from '../../types'
import NavigationEdit from './Edit.vue'
import NavigationView from './View.vue'
import configSchema from './schema.json'

export const navigationSchema: BlockSchema = {
  type: 'navigation',
  schema_version: '1.0',
  title: '导航',
  description: '站点主导航：品牌名与一组站内/HTTPS 链接。',
  category: 'layout',
  config_schema: configSchema as Readonly<Record<string, unknown>>,
  slots: [],
  dataRequirement: null,
  deprecated: false,
}

export const navigationBlock: BlockDefinition = {
  type: 'navigation',
  version: '1.0',
  defaults: {
    brand: '澄明科技',
    aria_label: '主导航',
    items: [
      { label: '首页', href: '/' },
      { label: '关于', href: '/about' },
      { label: '联系', href: '/contact' },
    ],
  },
  dataRequirement: null,
  schema: navigationSchema,
  view: NavigationView,
  edit: NavigationEdit,
}

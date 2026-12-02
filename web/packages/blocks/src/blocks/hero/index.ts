import { HERO_BANNER_SCHEMA } from '../../builtin-schemas'
import type { BlockDefinition, BlockSchema } from '../../types'
import HeroEdit from './Edit.vue'
import HeroView from './View.vue'
import configSchema from './schema.json'

export const heroBannerSchema: BlockSchema = {
  type: 'hero_banner',
  schema_version: '1.1',
  title: '首屏横幅',
  description: '页面顶部的主视觉、标题与行动按钮。',
  category: 'layout',
  config_schema: configSchema as Readonly<Record<string, unknown>>,
  slots: [],
  dataRequirement: null,
  deprecated: false,
}

export const heroBannerBlock: BlockDefinition = {
  type: 'hero_banner',
  version: '1.1',
  defaults: {
    title: '让内容运营更简单',
    subtitle: '用受 schema 约束的区块，快速搭建企业官网页面。',
    image_url: '',
    image_alt: '',
    align: 'left',
    cta_label: '了解详情',
    cta_href: '/about',
  },
  dataRequirement: null,
  schema: heroBannerSchema,
  view: HeroView,
  edit: HeroEdit,
}

/**
 * M0 样本 hero_banner@1.0 保留为 deprecated 版本：历史页面可能仍引用它，
 * 渲染与编辑仍可用，但新建区块只会拿到 1.1。
 */
export const legacyHeroBannerBlock: BlockDefinition = {
  type: 'hero_banner',
  version: '1.0',
  defaults: { title: '欢迎', subtitle: '', align: 'left' },
  dataRequirement: null,
  schema: HERO_BANNER_SCHEMA,
  view: HeroView,
  edit: HeroEdit,
}

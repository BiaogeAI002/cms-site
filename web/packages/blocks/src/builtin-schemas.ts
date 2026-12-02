import type { BlockSchema } from './types'

/**
 * 首版内置区块 schema 骨架，只用于联调注册表、schema 加载与降级渲染。
 *
 * 正式 schema 由服务端 `GET /api/v1/blocks/schemas`（API-044）下发，M2 以服务端为准；
 * 这里的版本与字段仅作为前端开发期的稳定样本。
 */
export const HERO_BANNER_SCHEMA: BlockSchema = {
  type: 'hero_banner',
  schema_version: '1.0',
  title: '首屏横幅',
  description: '页面顶部的主视觉、标题与行动按钮。',
  category: 'layout',
  config_schema: {
    type: 'object',
    additionalProperties: false,
    required: ['title'],
    properties: {
      title: { type: 'string', minLength: 1, maxLength: 120 },
      subtitle: { type: 'string', maxLength: 200 },
      image_media_id: { type: 'string' },
      align: { type: 'string', enum: ['left', 'center'] },
    },
  },
  slots: [
    {
      name: 'actions',
      description: '首屏行动按钮，可放置多个按钮链接。',
      allowed_types: ['button_link'],
    },
  ],
  deprecated: false,
}

export const BUTTON_LINK_SCHEMA: BlockSchema = {
  type: 'button_link',
  schema_version: '1.0',
  title: '按钮链接',
  description: '指向站内相对路径或 https 地址的按钮。',
  category: 'action',
  config_schema: {
    type: 'object',
    additionalProperties: false,
    required: ['label', 'href'],
    properties: {
      label: { type: 'string', minLength: 1, maxLength: 40 },
      href: { type: 'string', minLength: 1, maxLength: 2048 },
      variant: { type: 'string', enum: ['primary', 'secondary'] },
    },
  },
  slots: [],
  deprecated: false,
}

export const BUILTIN_BLOCK_SCHEMAS: readonly BlockSchema[] = [
  HERO_BANNER_SCHEMA,
  BUTTON_LINK_SCHEMA,
]

import type { BlockSchema } from './types'

/**
 * M0 遗留的 hero_banner@1.0 与 button_link@1.0 样本 schema。
 *
 * hero_banner@1.0 作为 deprecated 版本继续注册，用于验证旧内容可读可渲染；
 * 新建区块使用 blocks/hero 中的 1.1 定义。button_link 仅保留协议样本，
 * M2 页面编辑器不提供该类型。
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
      minItems: 0,
      maxItems: 5,
      uniqueItems: true,
    },
  ],
  dataRequirement: null,
  deprecated: true,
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
  dataRequirement: null,
  deprecated: true,
}

export const BUILTIN_BLOCK_SCHEMAS: readonly BlockSchema[] = [
  HERO_BANNER_SCHEMA,
  BUTTON_LINK_SCHEMA,
]

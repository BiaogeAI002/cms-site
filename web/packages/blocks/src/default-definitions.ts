import { buttonLinkBlock } from './blocks/button-link'
import { footerBlock } from './blocks/footer'
import { heroBannerBlock, legacyHeroBannerBlock } from './blocks/hero'
import { imageBlock } from './blocks/image'
import { listBlock } from './blocks/list'
import { navigationBlock } from './blocks/navigation'
import { richTextBlock } from './blocks/rich-text'
import { BlockDefinitionRegistry } from './definition-registry'
import type { BlockDefinition } from './types'

/**
 * 前端随包发布的区块定义。服务端 `GET /api/v1/blocks/schemas` 仍是协议事实来源；
 * M4 加载服务端 schema 时，只有这里存在对应 type@version 的版本才能渲染。
 */
export const BLOCK_DEFINITIONS: readonly BlockDefinition[] = [
  legacyHeroBannerBlock,
  heroBannerBlock,
  buttonLinkBlock,
  richTextBlock,
  imageBlock,
  listBlock,
  navigationBlock,
  footerBlock,
]

export const defaultBlockDefinitions = new BlockDefinitionRegistry()
defaultBlockDefinitions.registerAll(BLOCK_DEFINITIONS)

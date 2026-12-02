export type * from './types'
export {
  BlockRegistry,
  assertValidBlockSchema,
  blockTypeKey,
  compareVersions,
  type BlockListFilter,
} from './registry'
export {
  BlockDefinitionRegistry,
  type BlockDefinitionListFilter,
} from './definition-registry'
export { isRecord } from './guards'
export { validateBlockConfig, type ConfigValidationIssue } from './validate-config'
export {
  createHttpSchemaSource,
  createStaticSchemaSource,
  loadSchemas,
  parseBlockSchema,
  parseBlockSchemaList,
  type BlockSchemaSource,
} from './schema-loader'
export {
  BUILTIN_BLOCK_SCHEMAS,
  BUTTON_LINK_SCHEMA,
  HERO_BANNER_SCHEMA,
} from './builtin-schemas'
export {
  BLOCK_DEFINITIONS,
  defaultBlockDefinitions,
} from './default-definitions'
export { defaultBlockRegistry } from './default-registry'
export { buttonLinkBlock } from './blocks/button-link'
export { heroBannerBlock, heroBannerSchema, legacyHeroBannerBlock } from './blocks/hero'
export { richTextBlock, richTextSchema } from './blocks/rich-text'
export { imageBlock, imageSchema } from './blocks/image'
export { listBlock, listSchema } from './blocks/list'
export { navigationBlock, navigationSchema } from './blocks/navigation'
export { footerBlock, footerSchema } from './blocks/footer'
export {
  createMockBlockDataResolver,
  collectBlockDataRequests,
  resolvePageBlockData,
  type BlockDataMap,
  type BlockDataRequest,
  type BlockDataResolver,
} from './resolver/block-data-resolver'
export { isSafeHref, safeHref, safeImageSrc } from './safe-url'
export {
  consoleBlockDegradationReporter,
  createConsoleBlockDegradationReporter,
} from './degradation-reporter'
export { createMockMediaResolver } from './media-resolver'
export {
  MAX_BLOCK_DEPTH,
  MAX_PAGE_BLOCKS,
  MAX_SLOT_ITEMS,
  validateBlockTree,
  type BlockTreeIssue,
  type ValidateBlockTreeOptions,
} from './validate-tree'
export { readLinkItems } from './link-items'
export { default as BlockRenderer } from './components/BlockRenderer.vue'
export { default as LinkListEditor } from './components/LinkListEditor.vue'
export { default as SchemaForm } from './components/SchemaForm.vue'
export { default as UnknownBlock } from './components/UnknownBlock.vue'

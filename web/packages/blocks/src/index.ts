export type * from './types'
export {
  BlockRegistry,
  blockTypeKey,
  compareVersions,
  type BlockListFilter,
} from './registry'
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
export { defaultBlockRegistry } from './default-registry'
export { default as BlockRenderer } from './components/BlockRenderer.vue'
export { default as BlockView } from './components/BlockView.vue'
export { default as BlockEdit } from './components/BlockEdit.vue'
export { default as UnknownBlock } from './components/UnknownBlock.vue'

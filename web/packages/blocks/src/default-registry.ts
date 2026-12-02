import { BLOCK_DEFINITIONS } from './default-definitions'
import { BlockRegistry } from './registry'

/**
 * 仅包含 schema 的默认注册表，保留给 schema 查询与 M4 服务端 schema 合并使用。
 * 渲染与编辑请使用 defaultBlockDefinitions（带 View/Edit 定义）。
 */
export const defaultBlockRegistry = new BlockRegistry()
defaultBlockRegistry.registerAll(BLOCK_DEFINITIONS.map((definition) => definition.schema))

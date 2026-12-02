import { BUILTIN_BLOCK_SCHEMAS } from './builtin-schemas'
import { BlockRegistry } from './registry'

/**
 * 前端默认注册表：启动时注册内置 schema。
 * M2 会用 `GET /api/v1/blocks/schemas` 的结果补充或替换服务端权威版本。
 */
export const defaultBlockRegistry = new BlockRegistry()
defaultBlockRegistry.registerAll(BUILTIN_BLOCK_SCHEMAS)

import type { BlockDefinitionRegistry } from './definition-registry'
import { isRecord } from './guards'
import type { BlockSchema, BlockSlotSchema } from './types'
import { validateBlockConfig } from './validate-config'

export interface BlockTreeIssue {
  readonly blockId?: string
  readonly path: string
  readonly message: string
  readonly code:
    | 'invalid-block'
    | 'duplicate-id'
    | 'unknown-type'
    | 'invalid-config'
    | 'invalid-slots'
    | 'disallowed-type'
    | 'too-many-blocks'
    | 'too-many-slot-items'
    | 'too-deep'
}

export interface ValidateBlockTreeOptions {
  readonly maxBlocks?: number
  readonly maxSlotItems?: number
  readonly maxDepth?: number
  /** 服务端 API-044/045 返回的 schema 覆盖，键为 `type@version`。 */
  readonly schemaOverrides?: ReadonlyMap<string, BlockSchema>
}

export const MAX_PAGE_BLOCKS = 200
export const MAX_SLOT_ITEMS = 50
export const MAX_BLOCK_DEPTH = 5

/**
 * 保存前与渲染前的区块树校验（spec 6.2）：
 * - 单页 ≤200、单槽位 ≤50、嵌套深度 ≤5、页面内 id 唯一；
 * - type@version 必须注册，config 必须符合 schema；
 * - slots 键必须由 schema 声明，子区块类型不得超过 allowed_types。
 *
 * 服务端保存时仍会重新校验；这里用于编辑器快速反馈与渲染前的防御。
 */
export function validateBlockTree(
  blocks: readonly unknown[],
  registry: BlockDefinitionRegistry,
  options: ValidateBlockTreeOptions = {},
): BlockTreeIssue[] {
  const maxBlocks = options.maxBlocks ?? MAX_PAGE_BLOCKS
  const maxSlotItems = options.maxSlotItems ?? MAX_SLOT_ITEMS
  const maxDepth = options.maxDepth ?? MAX_BLOCK_DEPTH
  const issues: BlockTreeIssue[] = []
  const seenIds = new Set<string>()
  let totalBlocks = 0
  let blockLimitReported = false

  const visit = (
    value: unknown,
    path: string,
    depth: number,
    allowedTypes?: readonly string[] | null,
  ): void => {
    if (depth > maxDepth) {
      issues.push({ path, message: `区块嵌套超过 ${maxDepth} 层`, code: 'too-deep' })
      return
    }
    if (!isRecord(value)) {
      issues.push({ path, message: '区块必须是对象', code: 'invalid-block' })
      return
    }

    const blockId = typeof value.id === 'string' && value.id.length > 0 ? value.id : undefined
    const type = typeof value.type === 'string' && value.type.length > 0 ? value.type : undefined
    const version =
      typeof value.schema_version === 'string' && value.schema_version.length > 0
        ? value.schema_version
        : undefined

    if (!blockId || !type || !version || !isRecord(value.config) || !isRecord(value.slots)) {
      issues.push({
        path,
        blockId,
        message: '区块缺少 id/type/schema_version/config/slots 或类型不正确',
        code: 'invalid-block',
      })
      return
    }

    totalBlocks += 1
    if (totalBlocks > maxBlocks) {
      if (!blockLimitReported) {
        issues.push({ path, blockId, message: `单页区块不能超过 ${maxBlocks} 个`, code: 'too-many-blocks' })
        blockLimitReported = true
      }
      return
    }

    if (seenIds.has(blockId)) {
      issues.push({ path, blockId, message: `区块 id 重复：${blockId}`, code: 'duplicate-id' })
    } else {
      seenIds.add(blockId)
    }

    if (allowedTypes && allowedTypes.length > 0 && !allowedTypes.includes(type)) {
      issues.push({
        path,
        blockId,
        message: `槽位不允许区块类型 ${type}@${version}`,
        code: 'disallowed-type',
      })
    }

    const definition = registry.get(type, version)
    if (!definition) {
      issues.push({
        path,
        blockId,
        message: `未知区块类型 ${type}@${version}`,
        code: 'unknown-type',
      })
      return
    }

    const effectiveSchema =
      options.schemaOverrides?.get(`${type}@${version}`) ?? definition.schema
    for (const configIssue of validateBlockConfig(effectiveSchema, value.config)) {
      issues.push({
        path: `${path}.${configIssue.path}`,
        blockId,
        message: configIssue.message,
        code: 'invalid-config',
      })
    }

    validateSlots(value.slots, path, depth, effectiveSchema.slots, blockId)
  }

  const validateSlots = (
    slots: Record<string, unknown>,
    path: string,
    depth: number,
    schemaSlots: readonly BlockSlotSchema[],
    blockId: string,
  ): void => {
    const declaredSlots = new Map<string, BlockSlotSchema>(
      schemaSlots.map((slot) => [slot.name, slot]),
    )

    for (const [slotName, children] of Object.entries(slots)) {
      const slotPath = `${path}.slots.${slotName}`
      const slotSchema = declaredSlots.get(slotName)
      if (!slotSchema) {
        issues.push({
          path: slotPath,
          blockId,
          message: `槽位 ${slotName} 未在 schema 中声明`,
          code: 'invalid-slots',
        })
        continue
      }
      if (!Array.isArray(children)) {
        issues.push({
          path: slotPath,
          blockId,
          message: `槽位 ${slotName} 必须是数组`,
          code: 'invalid-slots',
        })
        continue
      }
      if (children.length > maxSlotItems) {
        issues.push({
          path: slotPath,
          blockId,
          message: `槽位 ${slotName} 不能超过 ${maxSlotItems} 个区块`,
          code: 'too-many-slot-items',
        })
      }
      children.forEach((child, index) => {
        visit(child, `${slotPath}[${index}]`, depth + 1, slotSchema.allowed_types)
      })
    }
  }

  blocks.forEach((block, index) => {
    visit(block, `blocks[${index}]`, 0)
  })
  return issues
}

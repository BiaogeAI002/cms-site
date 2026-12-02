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
    | 'too-few-slot-items'
    | 'too-many-slot-items'
    | 'duplicate-slot-items'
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
 * - 单页 ≤200、嵌套深度 ≤5、页面内 id 唯一；
 * - type@version 必须注册，config 必须符合 schema；
 * - slots 键必须由 schema 声明，子区块类型不得超过 allowed_types；
 * - 槽位数量与唯一性按 schema 的 minItems/maxItems/uniqueItems 校验。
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
      }
    }

    // 服务端按 schema 声明的槽位逐个校验，缺失槽位按空数组处理；
    // 前端保持同一口径，min_items/max_items/unique_items 才能与服务端拒绝结果一致。
    for (const slotSchema of schemaSlots) {
      const slotPath = `${path}.slots.${slotSchema.name}`
      const rawChildren = slots[slotSchema.name]
      if (rawChildren !== undefined && !Array.isArray(rawChildren)) continue

      const children = Array.isArray(rawChildren) ? rawChildren : []
      const maxItems = Math.min(slotSchema.maxItems, maxSlotItems)
      if (children.length < slotSchema.minItems) {
        issues.push({
          path: slotPath,
          blockId,
          message: `槽位 ${slotSchema.name} 至少需要 ${slotSchema.minItems} 个区块`,
          code: 'too-few-slot-items',
        })
      }
      if (children.length > maxItems) {
        issues.push({
          path: slotPath,
          blockId,
          message: `槽位 ${slotSchema.name} 不能超过 ${maxItems} 个区块`,
          code: 'too-many-slot-items',
        })
      }
      if (slotSchema.uniqueItems) {
        const seenSignatures = new Set<string>()
        children.forEach((child, index) => {
          if (!isRecord(child)) return
          if (typeof child.type !== 'string' || typeof child.schema_version !== 'string') return

          const signature = canonicalChildSignature(child)
          if (seenSignatures.has(signature)) {
            issues.push({
              path: `${slotPath}[${index}]`,
              blockId,
              message: `槽位 ${slotSchema.name} 不允许 type/version/config 完全相同的子区块`,
              code: 'duplicate-slot-items',
            })
          }
          seenSignatures.add(signature)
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

/**
 * 槽位唯一性按服务端口径比较 type + schema_version + config（键排序），
 * 实例 id 不参与判断，同一子区块被复制粘贴两次也应被拒绝。
 */
function canonicalChildSignature(block: Record<string, unknown>): string {
  return stableSerialize({
    type: block.type,
    schema_version: block.schema_version,
    config: block.config,
  })
}

/** 递归按键排序序列化，避免同一配置因键顺序不同而被误判为不同子区块。 */
function stableSerialize(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(stableSerialize).join(',')}]`
  }
  if (isRecord(value)) {
    const entries = Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stableSerialize(value[key])}`)
    return `{${entries.join(',')}}`
  }
  return JSON.stringify(value) ?? 'null'
}

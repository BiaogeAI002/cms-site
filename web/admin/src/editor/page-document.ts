import {
  MAX_BLOCK_DEPTH,
  compareVersions,
  defaultBlockDefinitions,
  isRecord,
  validateBlockConfig,
  validateBlockTree,
  type BlockDefinition,
  type BlockDefinitionRegistry,
  type BlockInstance,
  type BlockSchema,
} from '@cms/blocks'

/**
 * 页面文档的本地类型。
 *
 * 字段与 contracts/openapi.yaml 的 PageDetail / PageBlocksUpdateRequest 对齐：
 * 保存时只提交 `{ blocks, revision }`（API-019）；M4 接入 @cms/api-client 后
 * 可直接换成契约生成类型，页面编辑器与仓库边界不需要改结构。
 */
export interface PageDocument {
  readonly id: string
  readonly title: string
  readonly slug: string
  readonly revision: number
  readonly blocks: readonly BlockInstance[]
}

/** 保存/加载边界：M2 用本地 mock，M4 实现同一个接口并接公开 API。 */
export interface PageDocumentRepository {
  load(id: string): Promise<PageDocument | undefined>
  save(document: PageDocument): Promise<PageDocument>
  /** 浏览器缓存中发现的损坏记录；编辑器据此提示用户重置。 */
  getIssues?(): readonly string[]
  /** 清空本地 mock 并恢复种子数据；M4 无对应实现时隐藏入口。 */
  reset?(id?: string): Promise<void>
}

export interface BlockValidationIssue {
  readonly blockId?: string
  readonly path: string
  readonly message: string
}

export interface SanitizedBlock {
  readonly block?: BlockInstance
  readonly discarded: number
}

export interface SanitizedPage {
  readonly page?: PageDocument
  readonly discarded: number
}

/** 默认配置来自区块定义，深拷贝后编辑，避免多个页面实例共享同一对象。 */
export function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

export function createBlockInstance(definition: BlockDefinition, id: string): BlockInstance {
  return {
    id,
    type: definition.type,
    schema_version: definition.version,
    config: cloneJson(definition.defaults),
    slots: {},
  }
}

export function addBlock(
  blocks: readonly BlockInstance[],
  definition: BlockDefinition,
  id: string,
): BlockInstance[] {
  return [...blocks, createBlockInstance(definition, id)]
}

export function removeBlockAt(blocks: readonly BlockInstance[], index: number): BlockInstance[] {
  if (index < 0 || index >= blocks.length) return [...blocks]
  return blocks.filter((_, blockIndex) => blockIndex !== index)
}

/** 把区块从 from 移到 to；越界时原样返回副本，避免编辑器吞掉区块。 */
export function moveBlock(
  blocks: readonly BlockInstance[],
  from: number,
  to: number,
): BlockInstance[] {
  if (from < 0 || from >= blocks.length || to < 0 || to >= blocks.length) return [...blocks]

  const next = [...blocks]
  const [moved] = next.splice(from, 1)
  next.splice(to, 0, moved as BlockInstance)
  return next
}

export function moveBlockBy(
  blocks: readonly BlockInstance[],
  index: number,
  offset: number,
): BlockInstance[] {
  return moveBlock(blocks, index, index + offset)
}

/** 递归查找区块，槽位内的子区块也可被选中编辑。 */
export function findBlockById(
  blocks: readonly BlockInstance[],
  blockId: string,
): BlockInstance | undefined {
  for (const block of blocks) {
    if (block.id === blockId) return block
    for (const children of Object.values(block.slots)) {
      const found = findBlockById(children, blockId)
      if (found) return found
    }
  }
  return undefined
}

/** 区块在页面树中的深度；顶层为 0，用于限制新增槽位区块的嵌套。 */
export function findBlockDepth(
  blocks: readonly BlockInstance[],
  blockId: string,
  depth = 0,
): number | undefined {
  for (const block of blocks) {
    if (block.id === blockId) return depth
    for (const children of Object.values(block.slots)) {
      const found = findBlockDepth(children, blockId, depth + 1)
      if (found !== undefined) return found
    }
  }
  return undefined
}

export function updateBlockById(
  blocks: readonly BlockInstance[],
  blockId: string,
  updater: (block: BlockInstance) => BlockInstance,
): BlockInstance[] {
  return updateInternal(blocks, blockId, updater).blocks
}

function updateInternal(
  blocks: readonly BlockInstance[],
  blockId: string,
  updater: (block: BlockInstance) => BlockInstance,
): { blocks: BlockInstance[]; changed: boolean } {
  let changed = false
  const nextBlocks = blocks.map((block) => {
    if (block.id === blockId) {
      changed = true
      return updater(block)
    }

    let slotsChanged = false
    const nextSlots: Record<string, readonly BlockInstance[]> = {}
    for (const [slotName, children] of Object.entries(block.slots)) {
      const result = updateInternal(children, blockId, updater)
      nextSlots[slotName] = result.blocks
      if (result.changed) slotsChanged = true
    }
    if (!slotsChanged) return block

    changed = true
    return { ...block, slots: nextSlots }
  })

  return { blocks: changed ? nextBlocks : [...blocks], changed }
}

/** 递归移除区块；找不到时返回原数组副本。 */
export function removeBlockById(
  blocks: readonly BlockInstance[],
  blockId: string,
): BlockInstance[] {
  return removeInternal(blocks, blockId).blocks
}

function removeInternal(
  blocks: readonly BlockInstance[],
  blockId: string,
): { blocks: BlockInstance[]; removed: boolean } {
  let removed = false
  const nextBlocks: BlockInstance[] = []

  for (const block of blocks) {
    if (block.id === blockId) {
      removed = true
      continue
    }

    let slotsChanged = false
    const nextSlots: Record<string, readonly BlockInstance[]> = {}
    for (const [slotName, children] of Object.entries(block.slots)) {
      const result = removeInternal(children, blockId)
      nextSlots[slotName] = result.blocks
      if (result.removed) slotsChanged = true
    }

    if (slotsChanged) {
      removed = true
      nextBlocks.push({ ...block, slots: nextSlots })
    } else {
      nextBlocks.push(block)
    }
  }

  return { blocks: removed ? nextBlocks : [...blocks], removed }
}

export function addBlockToSlot(
  blocks: readonly BlockInstance[],
  parentId: string,
  slotName: string,
  definition: BlockDefinition,
  id: string,
): BlockInstance[] {
  return updateBlockById(blocks, parentId, (parent) => {
    const children = parent.slots[slotName] ?? []
    return {
      ...parent,
      slots: { ...parent.slots, [slotName]: [...children, createBlockInstance(definition, id)] },
    }
  })
}

export function updateBlockConfig(
  blocks: readonly BlockInstance[],
  index: number,
  config: Readonly<Record<string, unknown>>,
): BlockInstance[] {
  if (index < 0 || index >= blocks.length) return [...blocks]
  return blocks.map((block, blockIndex) =>
    blockIndex === index ? { ...block, config: cloneJson(config) } : block,
  )
}

export interface BlockSlotLocation {
  readonly parentId: string
  readonly parentType: string
  readonly slotName: string
  readonly allowedTypes?: readonly string[] | null
}

/** 找到区块所在的父槽位，用于切换类型时按 allowed_types 限制目标。 */
export function findBlockSlot(
  blocks: readonly BlockInstance[],
  blockId: string,
  registry: BlockDefinitionRegistry = defaultBlockDefinitions,
  depth = 0,
): BlockSlotLocation | undefined {
  if (depth > MAX_BLOCK_DEPTH) return undefined

  for (const block of blocks) {
    const definition = registry.get(block.type, block.schema_version)
    for (const [slotName, children] of Object.entries(block.slots)) {
      const slotSchema = definition?.schema.slots.find((slot) => slot.name === slotName)
      if (children.some((child) => child.id === blockId)) {
        return {
          parentId: block.id,
          parentType: block.type,
          slotName,
          allowedTypes: slotSchema?.allowed_types ?? null,
        }
      }
      const nested = findBlockSlot(children, blockId, registry, depth + 1)
      if (nested) return nested
    }
  }
  return undefined
}

export interface BlockSwitchResult {
  readonly block: BlockInstance
  readonly droppedConfigKeys: readonly string[]
  readonly droppedSlotNames: readonly string[]
}

/**
 * 切换已有区块的 type/version 时的配置迁移策略：
 * - 只保留目标 schema 声明且逐字段校验通过的 config 键，其余记录为 droppedConfigKeys；
 * - 目标 schema 未声明的槽位、或子区块类型不在 allowed_types 内的槽位记录为 droppedSlotNames；
 * - 最终 config 仍不合法时回退到目标默认配置，保证切换后可直接保存。
 */
export function switchBlockDefinition(
  block: BlockInstance,
  definition: BlockDefinition,
): BlockSwitchResult {
  const targetSchema = definition.schema
  const properties = isRecord(targetSchema.config_schema.properties)
    ? targetSchema.config_schema.properties
    : {}
  const droppedConfigKeys: string[] = []
  let config: Record<string, unknown> = cloneJson(definition.defaults)

  for (const [key, value] of Object.entries(block.config)) {
    const propertySchema = properties[key]
    if (!isRecord(propertySchema)) {
      droppedConfigKeys.push(key)
      continue
    }

    const fieldSchema = {
      ...targetSchema,
      config_schema: {
        type: 'object',
        additionalProperties: false,
        properties: { [key]: propertySchema },
      },
    } satisfies BlockSchema
    if (validateBlockConfig(fieldSchema, { [key]: value }).length === 0) {
      config[key] = cloneJson(value)
    } else {
      droppedConfigKeys.push(key)
    }
  }

  if (validateBlockConfig(targetSchema, config).length > 0) {
    for (const key of Object.keys(block.config)) {
      if (!droppedConfigKeys.includes(key)) droppedConfigKeys.push(key)
    }
    config = cloneJson(definition.defaults)
  }

  const droppedSlotNames: string[] = []
  const nextSlots: Record<string, readonly BlockInstance[]> = {}
  for (const [slotName, children] of Object.entries(block.slots)) {
    const slotSchema = targetSchema.slots.find((slot) => slot.name === slotName)
    if (!slotSchema) {
      droppedSlotNames.push(slotName)
      continue
    }

    const allowed = slotSchema.allowed_types
    const kept = children.filter(
      (child) => !allowed || allowed.length === 0 || allowed.includes(child.type),
    )
    if (kept.length !== children.length) droppedSlotNames.push(slotName)
    if (kept.length > 0) nextSlots[slotName] = kept
  }

  return {
    block: {
      id: block.id,
      type: definition.type,
      schema_version: definition.version,
      config,
      slots: nextSlots,
    },
    droppedConfigKeys,
    droppedSlotNames: [...new Set(droppedSlotNames)],
  }
}

/**
 * 保存前的前端校验：区块树结构、槽位与 config 都由 validateBlockTree 统一检查。
 * 服务端保存时仍会重新校验（spec 6.4），这里只用于快速反馈。
 */
export function validatePageBlocks(
  blocks: readonly unknown[],
  registry: BlockDefinitionRegistry = defaultBlockDefinitions,
  schemaOverrides?: ReadonlyMap<string, BlockSchema>,
): BlockValidationIssue[] {
  return validateBlockTree(blocks, registry, { schemaOverrides }).map((issue) => ({
    blockId: issue.blockId,
    path: issue.path,
    message: issue.message,
  }))
}

/** 编辑器“添加区块”只列每种类型的最新非 deprecated 版本。 */
export function availableBlockDefinitions(
  registry: BlockDefinitionRegistry = defaultBlockDefinitions,
): BlockDefinition[] {
  const latestByType = new Map<string, BlockDefinition>()

  for (const definition of registry.list({ includeDeprecated: false })) {
    const current = latestByType.get(definition.type)
    if (!current || compareVersions(definition.version, current.version) > 0) {
      latestByType.set(definition.type, definition)
    }
  }

  return [...latestByType.values()].sort((left, right) =>
    left.type < right.type ? -1 : left.type > right.type ? 1 : 0,
  )
}

/** 槽位可新增的区块定义：非 deprecated 且满足 allowed_types。 */
export function availableSlotDefinitions(
  slot: { readonly allowed_types?: readonly string[] | null },
  registry: BlockDefinitionRegistry = defaultBlockDefinitions,
): BlockDefinition[] {
  const allowed = slot.allowed_types
  return availableBlockDefinitions(registry).filter(
    (definition) => !allowed || allowed.length === 0 || allowed.includes(definition.type),
  )
}

/**
 * 读取 localStorage 等外部数据时逐层校验并丢弃损坏区块。
 * 返回 discarded 数量，编辑器据此提示而不是白屏。
 */
export function sanitizePageDocument(value: unknown): SanitizedPage {
  if (
    !isRecord(value) ||
    typeof value.id !== 'string' ||
    value.id.length === 0 ||
    typeof value.title !== 'string' ||
    typeof value.slug !== 'string' ||
    typeof value.revision !== 'number' ||
    !Number.isInteger(value.revision) ||
    value.revision < 1 ||
    !Array.isArray(value.blocks)
  ) {
    return { discarded: 0 }
  }

  const seenIds = new Set<string>()
  let discarded = 0
  const blocks: BlockInstance[] = []

  for (const rawBlock of value.blocks) {
    const result = sanitizeBlockInstance(rawBlock, 0, seenIds)
    discarded += result.discarded
    if (result.block) blocks.push(result.block)
  }

  return {
    page: {
      id: value.id,
      title: value.title,
      slug: value.slug,
      revision: value.revision,
      blocks,
    },
    discarded,
  }
}

export function sanitizeBlockInstance(
  value: unknown,
  depth: number,
  seenIds: Set<string> = new Set(),
): SanitizedBlock {
  if (depth > MAX_BLOCK_DEPTH || !isRecord(value)) return { discarded: 1 }

  const { id, type, schema_version: version, config, slots } = value
  if (
    typeof id !== 'string' ||
    id.length === 0 ||
    typeof type !== 'string' ||
    type.length === 0 ||
    typeof version !== 'string' ||
    version.length === 0 ||
    !isRecord(config) ||
    !isRecord(slots)
  ) {
    return { discarded: 1 }
  }
  if (seenIds.has(id)) return { discarded: 1 }
  seenIds.add(id)

  let discarded = 0
  const nextSlots: Record<string, readonly BlockInstance[]> = {}
  for (const [slotName, children] of Object.entries(slots)) {
    if (!Array.isArray(children)) {
      discarded += 1
      nextSlots[slotName] = []
      continue
    }

    const nextChildren: BlockInstance[] = []
    for (const child of children) {
      const result = sanitizeBlockInstance(child, depth + 1, seenIds)
      discarded += result.discarded
      if (result.block) nextChildren.push(result.block)
    }
    nextSlots[slotName] = nextChildren
  }

  return {
    block: {
      id,
      type,
      schema_version: version,
      config: cloneJson(config),
      slots: nextSlots,
    },
    discarded,
  }
}

/** 区块 id 使用契约要求的 UUID；缺少 randomUUID 时用 getRandomValues 生成 v4。 */
export function generateBlockId(): string {
  const cryptoObject = globalThis.crypto
  if (cryptoObject && typeof cryptoObject.randomUUID === 'function') {
    return cryptoObject.randomUUID()
  }
  if (cryptoObject && typeof cryptoObject.getRandomValues === 'function') {
    const bytes = new Uint8Array(16)
    cryptoObject.getRandomValues(bytes)
    bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40
    bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80
    const hex = [...bytes].map((byte) => byte.toString(16).padStart(2, '0'))
    return [
      hex.slice(0, 4).join(''),
      hex.slice(4, 6).join(''),
      hex.slice(6, 8).join(''),
      hex.slice(8, 10).join(''),
      hex.slice(10, 16).join(''),
    ].join('-')
  }
  throw new Error('当前环境缺少安全随机数，无法生成符合契约的区块 id')
}

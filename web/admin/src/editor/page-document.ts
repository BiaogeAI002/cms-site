import {
  compareVersions,
  defaultBlockDefinitions,
  validateBlockConfig,
  type BlockDefinition,
  type BlockDefinitionRegistry,
  type BlockInstance,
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
}

export interface BlockValidationIssue {
  readonly blockId: string
  readonly path: string
  readonly message: string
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
  if (!moved) return [...blocks]
  next.splice(to, 0, moved)
  return next
}

export function moveBlockBy(
  blocks: readonly BlockInstance[],
  index: number,
  offset: number,
): BlockInstance[] {
  return moveBlock(blocks, index, index + offset)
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

/**
 * 保存前的前端校验：未知区块与配置 schema 错误都阻止保存，
 * 但服务端仍会重新校验（spec 6.4），这里只用于快速反馈。
 */
export function validatePageBlocks(
  blocks: readonly BlockInstance[],
  registry: BlockDefinitionRegistry = defaultBlockDefinitions,
): BlockValidationIssue[] {
  return blocks.flatMap((block, index): BlockValidationIssue[] => {
    const definition = registry.get(block.type, block.schema_version)
    if (!definition) {
      return [
        {
          blockId: block.id,
          path: `blocks[${index}]`,
          message: `未知区块类型 ${block.type}@${block.schema_version}`,
        },
      ]
    }

    return validateBlockConfig(definition.schema, block.config).map((issue) => ({
      blockId: block.id,
      path: `blocks[${index}].${issue.path}`,
      message: issue.message,
    }))
  })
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

/** 区块 id 使用 UUID；旧浏览器缺少 randomUUID 时退化为时间戳 + 随机串。 */
export function generateBlockId(): string {
  const cryptoObject = globalThis.crypto
  if (cryptoObject && typeof cryptoObject.randomUUID === 'function') {
    return cryptoObject.randomUUID()
  }
  return `block_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`
}

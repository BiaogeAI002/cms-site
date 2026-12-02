import { isRecord } from './guards'
import { assertValidBlockSchema, blockTypeKey, compareVersions } from './registry'
import type { BlockDefinition } from './types'
import { validateBlockConfig } from './validate-config'

const BLOCK_TYPE_PATTERN = /^[a-z][a-z0-9_]{1,63}$/
const SCHEMA_VERSION_PATTERN = /^\d+\.\d+$/

export interface BlockDefinitionListFilter {
  readonly type?: string
  /**
   * 是否包含 deprecated 版本，默认包含。
   * 已存内容的渲染与编辑需要旧版本；编辑器“新建区块”场景必须传 false。
   */
  readonly includeDeprecated?: boolean
}

/**
 * 区块定义注册表：在 schema 注册之外，把每个 type@version 绑定到具体 View/Edit 组件。
 *
 * 服务端 schema 仍是协议事实来源；前端定义注册表负责回答“这个版本由哪个组件渲染”。
 * 找不到定义时，渲染层据此走未知区块降级，而不是白屏。
 */
export class BlockDefinitionRegistry {
  private readonly definitions = new Map<string, BlockDefinition>()

  register(definition: BlockDefinition): void {
    assertValidDefinition(definition)

    const key = blockTypeKey(definition.type, definition.version)
    if (this.definitions.has(key)) {
      throw new Error(`区块 ${key} 已注册；已发布版本不可覆盖，只能追加新版本`)
    }

    this.definitions.set(key, Object.freeze(definition))
  }

  registerAll(definitions: readonly BlockDefinition[]): void {
    for (const definition of definitions) {
      this.register(definition)
    }
  }

  /** 精确查询 type@version；旧版本只要显式指定就仍可渲染与编辑。 */
  get(type: string, version: string): BlockDefinition | undefined {
    return this.definitions.get(blockTypeKey(type, version))
  }

  has(type: string, version: string): boolean {
    return this.definitions.has(blockTypeKey(type, version))
  }

  list(filter: BlockDefinitionListFilter = {}): BlockDefinition[] {
    const { type, includeDeprecated = true } = filter

    return [...this.definitions.values()].filter((definition) => {
      if (type !== undefined && definition.type !== type) return false
      if (!includeDeprecated && definition.schema.deprecated) return false
      return true
    })
  }

  /** 该类型最新的未废弃版本；编辑器新建区块时使用，旧内容仍按原版本读取。 */
  latest(type: string): BlockDefinition | undefined {
    const candidates = this.list({ type, includeDeprecated: false })
    return candidates.sort((left, right) => compareVersions(right.version, left.version))[0]
  }

  get size(): number {
    return this.definitions.size
  }
}

function assertValidDefinition(definition: BlockDefinition): void {
  const key = `${definition.type}@${definition.version}`

  if (!BLOCK_TYPE_PATTERN.test(definition.type)) {
    throw new Error(`区块 type 不合法：${definition.type}（需匹配 ${BLOCK_TYPE_PATTERN}）`)
  }
  if (!SCHEMA_VERSION_PATTERN.test(definition.version)) {
    throw new Error(`区块版本不合法：${key}（需形如 1.0）`)
  }
  if (
    definition.schema.type !== definition.type ||
    definition.schema.schema_version !== definition.version
  ) {
    throw new Error(`区块定义 ${key} 与 schema 的 type/schema_version 不一致`)
  }
  assertValidBlockSchema(definition.schema)

  if (!isRecord(definition.defaults)) {
    throw new Error(`区块 ${key} 的 defaults 必须是对象`)
  }
  assertValidDataRequirement(definition, key)

  if (!definition.view || !definition.edit) {
    throw new Error(`区块 ${key} 必须同时提供 view 与 edit 组件`)
  }

  // 新建区块必须能直接进入合法状态，否则编辑器一添加就报错。
  const issues = validateBlockConfig(definition.schema, definition.defaults)
  if (issues.length > 0) {
    const detail = issues.map((issue) => `${issue.path} ${issue.message}`).join('；')
    throw new Error(`区块 ${key} 的 defaults 不符合 config_schema：${detail}`)
  }
}

function assertValidDataRequirement(definition: BlockDefinition, key: string): void {
  const requirement = definition.dataRequirement
  if (requirement === null) return

  if (!isRecord(requirement) || typeof requirement.source !== 'string' || requirement.source === '') {
    throw new Error(`区块 ${key} 的 dataRequirement 必须包含非空 source`)
  }
  if (requirement.collection !== undefined && typeof requirement.collection !== 'string') {
    throw new Error(`区块 ${key} 的 dataRequirement.collection 必须是字符串`)
  }
  if (
    requirement.limit !== undefined &&
    (typeof requirement.limit !== 'number' || !Number.isInteger(requirement.limit) || requirement.limit < 0)
  ) {
    throw new Error(`区块 ${key} 的 dataRequirement.limit 必须是非负整数`)
  }
}

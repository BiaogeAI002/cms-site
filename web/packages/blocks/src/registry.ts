import type { BlockSchema } from './types'

/** 区块 type 规则与服务端契约一致：小写字母开头，允许数字与下划线。 */
const BLOCK_TYPE_PATTERN = /^[a-z][a-z0-9_]{1,63}$/
/** schema 版本只允许 major.minor，例如 1.0 / 1.10。 */
const SCHEMA_VERSION_PATTERN = /^\d+\.\d+$/
/** 槽位名规则与服务端契约一致。 */
const SLOT_NAME_PATTERN = /^[a-z][a-z0-9_]{0,31}$/

/**
 * 注册表键：`type@version`。
 * 同一 type 可以有多个版本，但已发布版本不允许原地覆盖（spec 6.3）。
 */
export function blockTypeKey(type: string, version: string): string {
  return `${type}@${version}`
}

export interface BlockListFilter {
  readonly type?: string
  /**
   * 是否包含 deprecated 版本，默认包含。
   * 已存内容仍需按旧版本渲染；编辑器“新建区块”场景应传 false。
   */
  readonly includeDeprecated?: boolean
}

/**
 * 区块类型注册表：负责 type@version 的注册、查询与列表。
 *
 * 服务端注册表是唯一事实来源；前端注册表在启动时由内置 schema 与
 * `GET /api/v1/blocks/schemas` 的返回值填充，只用于渲染与表单生成。
 */
export class BlockRegistry {
  private readonly schemas = new Map<string, BlockSchema>()

  register(schema: BlockSchema): void {
    assertValidBlockSchema(schema)

    const key = blockTypeKey(schema.type, schema.schema_version)
    if (this.schemas.has(key)) {
      throw new Error(`区块 ${key} 已注册；已发布版本不可覆盖，只能追加新版本`)
    }

    // 注册后的 schema 视为不可变，避免不同页面共享同一对象时被意外修改。
    this.schemas.set(key, Object.freeze(schema))
  }

  registerAll(schemas: readonly BlockSchema[]): void {
    for (const schema of schemas) {
      this.register(schema)
    }
  }

  /** 精确查询 type@version；旧版本只要显式指定就仍可渲染。 */
  get(type: string, version: string): BlockSchema | undefined {
    return this.schemas.get(blockTypeKey(type, version))
  }

  has(type: string, version: string): boolean {
    return this.schemas.has(blockTypeKey(type, version))
  }

  list(filter: BlockListFilter = {}): BlockSchema[] {
    const { type, includeDeprecated = true } = filter

    return [...this.schemas.values()].filter((schema) => {
      if (type !== undefined && schema.type !== type) return false
      if (!includeDeprecated && schema.deprecated) return false
      return true
    })
  }

  /** 该类型最新的未废弃版本；编辑器新建区块时使用。 */
  latest(type: string): BlockSchema | undefined {
    const candidates = this.list({ type, includeDeprecated: false })
    return candidates.sort((left, right) => compareVersions(right.schema_version, left.schema_version))[0]
  }

  get size(): number {
    return this.schemas.size
  }
}

/** 按 major、minor 数字段比较版本，避免字符串比较把 1.10 排在 1.9 之前。 */
export function compareVersions(left: string, right: string): number {
  const [leftMajor = '0', leftMinor = '0'] = left.split('.')
  const [rightMajor = '0', rightMinor = '0'] = right.split('.')
  return Number(leftMajor) - Number(rightMajor) || Number(leftMinor) - Number(rightMinor)
}

export function assertValidBlockSchema(schema: BlockSchema): void {
  if (!BLOCK_TYPE_PATTERN.test(schema.type)) {
    throw new Error(`区块 type 不合法：${schema.type}（需匹配 ${BLOCK_TYPE_PATTERN}）`)
  }
  if (!SCHEMA_VERSION_PATTERN.test(schema.schema_version)) {
    throw new Error(`区块版本不合法：${schema.type}@${schema.schema_version}（需形如 1.0）`)
  }
  if (!Array.isArray(schema.slots)) {
    throw new Error(`区块 ${schema.type}@${schema.schema_version} 的 slots 必须是数组`)
  }
  for (const slot of schema.slots) {
    if (!SLOT_NAME_PATTERN.test(slot.name)) {
      throw new Error(`区块 ${schema.type}@${schema.schema_version} 的槽位名不合法：${slot.name}`)
    }
  }
}

import { isRecord } from './guards'
import type { BlockRegistry } from './registry'
import type { BlockDataRequirement, BlockSchema, BlockSlotSchema } from './types'

/** 契约中 BlockSlotSchema 的缺省约束；服务端旧版本或手工样本省略字段时沿用。 */
const DEFAULT_SLOT_MIN_ITEMS = 0
const DEFAULT_SLOT_MAX_ITEMS = 50
const DEFAULT_SLOT_UNIQUE_ITEMS = false

/** schema 来源：M2 从 GET /api/v1/blocks/schemas 获取，M0 用静态样本验证链路。 */
export interface BlockSchemaSource {
  readonly name: string
  load(): Promise<readonly BlockSchema[]>
}

/** 静态 schema 源，用于内置样本与测试。 */
export function createStaticSchemaSource(
  name: string,
  schemas: readonly BlockSchema[],
): BlockSchemaSource {
  return {
    name,
    load: async () => schemas,
  }
}

/**
 * 契约响应源：读取 `{ items: BlockSchema[] }`。
 * M0 不发起真实请求；M2 在管理端启动时注入带会话与 CSRF 的 fetch 实现。
 */
export function createHttpSchemaSource(
  url: string,
  fetchImpl: typeof fetch = fetch,
): BlockSchemaSource {
  return {
    name: url,
    async load() {
      const response = await fetchImpl(url, { headers: { accept: 'application/json' } })
      if (!response.ok) {
        throw new Error(`加载区块 schema 失败：${url} 返回 ${response.status}`)
      }
      return parseBlockSchemaList(await response.json())
    },
  }
}

/** 读取契约响应体 `{ items: [...] }`；结构不符时直接报错，避免脏数据进入注册表。 */
export function parseBlockSchemaList(input: unknown): BlockSchema[] {
  if (!isRecord(input) || !Array.isArray(input.items)) {
    throw new Error('区块 schema 响应缺少 items 数组')
  }
  return input.items.map((item, index) => parseBlockSchema(item, `items[${index}]`))
}

/**
 * 逐字段校验单个区块 schema；未知字段忽略，缺失或类型错误则拒绝。
 *
 * API-044 使用 snake_case（data_requirement / min_items / max_items / unique_items），
 * 前端模型与 resolver 使用 camelCase，因此这里显式归一化；不能依赖对象展开，
 * 否则 API 字段名与前端读取的 definition.dataRequirement 对不上。
 */
export function parseBlockSchema(input: unknown, path = 'schema'): BlockSchema {
  if (!isRecord(input)) {
    throw new Error(`${path} 必须是对象`)
  }

  const type = readString(input, 'type', path)
  const schemaVersion = readString(input, 'schema_version', path)
  const title = readString(input, 'title', path)
  const description = readString(input, 'description', path)
  const category = readString(input, 'category', path)

  if (!isRecord(input.config_schema)) {
    throw new Error(`${path}.config_schema 必须是对象`)
  }
  if (!Array.isArray(input.slots)) {
    throw new Error(`${path}.slots 必须是数组`)
  }
  if (typeof input.deprecated !== 'boolean') {
    throw new Error(`${path}.deprecated 必须是布尔值`)
  }

  return {
    type,
    schema_version: schemaVersion,
    title,
    description,
    category,
    config_schema: input.config_schema,
    slots: input.slots.map((slot, index) => parseSlotSchema(slot, `${path}.slots[${index}]`)),
    dataRequirement: parseDataRequirement(input.data_requirement, `${path}.data_requirement`),
    deprecated: input.deprecated,
  }
}

/** 从 schema 源加载并注册全部区块；重复 type@version 会由注册表拒绝。 */
export async function loadSchemas(
  registry: BlockRegistry,
  source: BlockSchemaSource,
): Promise<BlockSchema[]> {
  const schemas = await source.load()
  registry.registerAll(schemas)
  return [...schemas]
}

/**
 * 解析槽位声明：allowed_types 允许省略/null，min_items/max_items/unique_items
 * 缺省时按契约默认值补齐，三者都会进入前端槽位校验（validateBlockTree）。
 */
function parseSlotSchema(input: unknown, path: string): BlockSlotSchema {
  if (!isRecord(input)) {
    throw new Error(`${path} 必须是对象`)
  }

  const name = readString(input, 'name', path)
  const description = readString(input, 'description', path)
  const allowedTypes = input.allowed_types

  if (
    allowedTypes !== undefined &&
    allowedTypes !== null &&
    (!Array.isArray(allowedTypes) || !allowedTypes.every((item) => typeof item === 'string'))
  ) {
    throw new Error(`${path}.allowed_types 必须是字符串数组或 null`)
  }

  return {
    name,
    description,
    allowed_types: allowedTypes ?? null,
    minItems: readNonNegativeInteger(input.min_items, `${path}.min_items`, DEFAULT_SLOT_MIN_ITEMS),
    maxItems: readNonNegativeInteger(input.max_items, `${path}.max_items`, DEFAULT_SLOT_MAX_ITEMS),
    uniqueItems: readBoolean(input.unique_items, `${path}.unique_items`, DEFAULT_SLOT_UNIQUE_ITEMS),
  }
}

/**
 * 解析动态区块的 data_requirement。
 *
 * null/缺失表示该区块不需要额外取数；collection 与 limit 在契约中可空，
 * 前端模型用 undefined 表示“未声明”，resolver 无需区分 null 与缺失。
 * params 原样透传，是否可解析由 M4 的取数实现决定。
 */
function parseDataRequirement(input: unknown, path: string): BlockDataRequirement | null {
  if (input === undefined || input === null) return null
  if (!isRecord(input)) {
    throw new Error(`${path} 必须是对象或 null`)
  }

  const source = readString(input, 'source', path)
  if (source.length === 0) {
    throw new Error(`${path}.source 不能为空`)
  }

  const collection = input.collection
  if (collection !== undefined && collection !== null && typeof collection !== 'string') {
    throw new Error(`${path}.collection 必须是字符串或 null`)
  }

  const limit = input.limit
  if (
    limit !== undefined &&
    limit !== null &&
    (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 0)
  ) {
    throw new Error(`${path}.limit 必须是非负整数或 null`)
  }

  if (input.params !== undefined && !isRecord(input.params)) {
    throw new Error(`${path}.params 必须是对象`)
  }

  return {
    source,
    ...(typeof collection === 'string' ? { collection } : {}),
    ...(typeof limit === 'number' ? { limit } : {}),
    ...(input.params !== undefined ? { params: input.params as Readonly<Record<string, unknown>> } : {}),
  }
}

function readString(input: Record<string, unknown>, key: string, path: string): string {
  const value = input[key]
  if (typeof value !== 'string') {
    throw new Error(`${path}.${key} 必须是字符串`)
  }
  return value
}

/** 读取非负整数；undefined 使用契约默认值，其余非法值（含负数/小数）明确拒绝。 */
function readNonNegativeInteger(value: unknown, path: string, fallback: number): number {
  if (value === undefined) return fallback
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
    throw new Error(`${path} 必须是非负整数`)
  }
  return value
}

function readBoolean(value: unknown, path: string, fallback: boolean): boolean {
  if (value === undefined) return fallback
  if (typeof value !== 'boolean') {
    throw new Error(`${path} 必须是布尔值`)
  }
  return value
}

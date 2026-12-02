import { isRecord } from './guards'
import type { BlockRegistry } from './registry'
import type { BlockSchema, BlockSlotSchema } from './types'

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

/** 逐字段校验单个区块 schema；未知字段忽略，缺失或类型错误则拒绝。 */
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
  }
}

function readString(input: Record<string, unknown>, key: string, path: string): string {
  const value = input[key]
  if (typeof value !== 'string') {
    throw new Error(`${path}.${key} 必须是字符串`)
  }
  return value
}

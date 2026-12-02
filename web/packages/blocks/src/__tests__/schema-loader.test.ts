import { describe, expect, it, vi } from 'vitest'
import { HERO_BANNER_SCHEMA } from '../builtin-schemas'
import { BlockRegistry } from '../registry'
import {
  createHttpSchemaSource,
  createStaticSchemaSource,
  loadSchemas,
  parseBlockSchema,
  parseBlockSchemaList,
} from '../schema-loader'

const validSchema = {
  type: 'hero_banner',
  schema_version: '1.0',
  title: '首屏横幅',
  description: '',
  category: 'layout',
  config_schema: { type: 'object' },
  slots: [],
  deprecated: false,
}

describe('schema 加载器', () => {
  it('从静态源加载并注册区块 schema', async () => {
    const registry = new BlockRegistry()

    const loaded = await loadSchemas(
      registry,
      createStaticSchemaSource('builtin', [HERO_BANNER_SCHEMA]),
    )

    expect(loaded).toHaveLength(1)
    expect(registry.get('hero_banner', '1.0')?.title).toBe('首屏横幅')
  })

  it('响应缺少 items 时拒绝进入注册表', () => {
    expect(() => parseBlockSchemaList({ data: [] })).toThrow(/items/)
    expect(() => parseBlockSchemaList(null)).toThrow(/items/)
  })

  it('解析合法 { items } 响应', () => {
    const schemas = parseBlockSchemaList({ items: [validSchema] })

    expect(schemas).toHaveLength(1)
    expect(schemas[0]?.type).toBe('hero_banner')
  })

  it('逐字段拒绝类型错误或缺失的 schema', () => {
    expect(() => parseBlockSchema('oops')).toThrow(/必须是对象/)
    expect(() => parseBlockSchema({ ...validSchema, type: 42 })).toThrow(/type 必须是字符串/)
    expect(() => parseBlockSchema({ ...validSchema, config_schema: [] })).toThrow(
      /config_schema 必须是对象/,
    )
    expect(() => parseBlockSchema({ ...validSchema, slots: 'oops' })).toThrow(/slots 必须是数组/)
    expect(() => parseBlockSchema({ ...validSchema, deprecated: 'no' })).toThrow(
      /deprecated 必须是布尔值/,
    )
    expect(() => parseBlockSchema({ ...validSchema, slots: ['oops'] })).toThrow(
      /slots\[0\] 必须是对象/,
    )
    expect(() =>
      parseBlockSchema({ ...validSchema, slots: [{ name: 'actions', description: '', allowed_types: [42] }] }),
    ).toThrow(/allowed_types 必须是字符串数组或 null/)
  })

  it('槽位 allowed_types 允许省略或显式 null', () => {
    const omitted = parseBlockSchema({
      ...validSchema,
      slots: [{ name: 'actions', description: '' }],
    })
    const explicitNull = parseBlockSchema({
      ...validSchema,
      slots: [{ name: 'actions', description: '', allowed_types: null }],
    })

    expect(omitted.slots[0]?.allowed_types).toBeNull()
    expect(explicitNull.slots[0]?.allowed_types).toBeNull()
  })

  it('HTTP schema 源成功时解析响应', async () => {
    const fetchImpl = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ items: [validSchema] }),
    })) as unknown as typeof fetch
    const source = createHttpSchemaSource('/api/v1/blocks/schemas', fetchImpl)

    const schemas = await source.load()

    expect(fetchImpl).toHaveBeenCalledWith('/api/v1/blocks/schemas', {
      headers: { accept: 'application/json' },
    })
    expect(schemas).toHaveLength(1)
    expect(source.name).toBe('/api/v1/blocks/schemas')
  })

  it('HTTP schema 源在非 2xx 时明确报错', async () => {
    const fetchImpl = vi.fn(async () => ({
      ok: false,
      status: 500,
      json: async () => ({}),
    })) as unknown as typeof fetch

    await expect(
      createHttpSchemaSource('/api/v1/blocks/schemas', fetchImpl).load(),
    ).rejects.toThrow(/返回 500/)
  })
})

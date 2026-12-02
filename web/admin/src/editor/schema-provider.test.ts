import { describe, expect, it, vi } from 'vitest'
import { defaultBlockDefinitions } from '@cms/blocks'
import {
  createHttpBlockSchemaProvider,
  createStaticBlockSchemaProvider,
} from './schema-provider'

const heroSchema = defaultBlockDefinitions.get('hero_banner', '1.1')!.schema
const footerSchema = defaultBlockDefinitions.get('footer', '1.0')!.schema

describe('BlockSchemaProvider', () => {
  it('静态 provider 返回全部 schema，并按类型过滤 API-045 结果', async () => {
    const provider = createStaticBlockSchemaProvider('mock', [heroSchema, footerSchema])

    expect(provider.name).toBe('mock')
    expect(await provider.loadAll()).toEqual([heroSchema, footerSchema])
    expect(await provider.loadType('hero_banner')).toEqual([heroSchema])
    expect(await provider.loadType('missing')).toEqual([])
  })

  it('HTTP provider 读取 API-044 列表', async () => {
    const fetchImpl = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ items: [heroSchema] }),
    })) as unknown as typeof fetch
    const provider = createHttpBlockSchemaProvider('/api/v1/blocks/schemas', fetchImpl)

    expect(await provider.loadAll()).toEqual([heroSchema])
    expect(provider.name).toBe('/api/v1/blocks/schemas')
    expect(fetchImpl).toHaveBeenCalledWith('/api/v1/blocks/schemas', {
      headers: { accept: 'application/json' },
    })
  })

  it('HTTP provider 按类型读取 API-045 列表并处理 URL 编码', async () => {
    const fetchImpl = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ items: [heroSchema] }),
    })) as unknown as typeof fetch
    const provider = createHttpBlockSchemaProvider('/api/v1/blocks/schemas/', fetchImpl)

    expect(await provider.loadType('hero banner')).toEqual([heroSchema])
    expect(fetchImpl).toHaveBeenLastCalledWith('/api/v1/blocks/schemas/hero%20banner', {
      headers: { accept: 'application/json' },
    })
  })

  it('HTTP provider 在非 2xx 时明确报错', async () => {
    const fetchImpl = vi.fn(async () => ({
      ok: false,
      status: 404,
      json: async () => ({}),
    })) as unknown as typeof fetch
    const provider = createHttpBlockSchemaProvider('/api/v1/blocks/schemas', fetchImpl)

    await expect(provider.loadType('missing')).rejects.toThrow(/返回 404/)
  })
})

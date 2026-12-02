import { describe, expect, it } from 'vitest'
import { HERO_BANNER_SCHEMA } from '../builtin-schemas'
import { BlockRegistry } from '../registry'
import {
  createStaticSchemaSource,
  loadSchemas,
  parseBlockSchemaList,
} from '../schema-loader'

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
  })
})

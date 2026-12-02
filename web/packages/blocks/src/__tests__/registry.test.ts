import { describe, expect, it } from 'vitest'
import { BlockRegistry, blockTypeKey, compareVersions } from '../registry'
import type { BlockSchema } from '../types'

function makeSchema(overrides: Partial<BlockSchema> = {}): BlockSchema {
  return {
    type: 'hero_banner',
    schema_version: '1.0',
    title: '首屏横幅',
    description: '',
    category: 'layout',
    config_schema: { type: 'object' },
    slots: [],
    dataRequirement: null,
    deprecated: false,
    ...overrides,
  }
}

describe('BlockRegistry', () => {
  it('按 type@version 注册与精确查询', () => {
    // Arrange
    const registry = new BlockRegistry()
    const schema = makeSchema()

    // Act
    registry.register(schema)

    // Assert
    expect(blockTypeKey('hero_banner', '1.0')).toBe('hero_banner@1.0')
    expect(registry.get('hero_banner', '1.0')).toBe(schema)
    expect(registry.get('hero_banner', '2.0')).toBeUndefined()
    expect(registry.has('hero_banner', '1.0')).toBe(true)
    expect(registry.size).toBe(1)
  })

  it('同一 type@version 不可重复注册', () => {
    const registry = new BlockRegistry()
    registry.register(makeSchema())

    expect(() => registry.register(makeSchema({ title: '修改后的标题' }))).toThrow(/已注册/)
  })

  it('列表支持类型过滤，并默认保留已废弃版本供旧内容渲染', () => {
    // Arrange
    const registry = new BlockRegistry()
    registry.register(makeSchema())
    registry.register(makeSchema({ schema_version: '1.1', deprecated: true }))
    registry.register(makeSchema({ type: 'button_link' }))

    // Act / Assert
    expect(registry.list({ type: 'hero_banner' })).toHaveLength(2)
    expect(registry.list({ type: 'hero_banner', includeDeprecated: false })).toHaveLength(1)
    expect(registry.list()).toHaveLength(3)
    expect(registry.latest('hero_banner')?.schema_version).toBe('1.0')
  })

  it('拒绝非法 type 与版本号', () => {
    expect(() => new BlockRegistry().register(makeSchema({ type: 'Hero' }))).toThrow(/type/)
    expect(() => new BlockRegistry().register(makeSchema({ schema_version: '1' }))).toThrow(
      /版本/,
    )
  })

  it('版本比较按数字段进行，1.10 高于 1.9', () => {
    expect(compareVersions('1.10', '1.9')).toBeGreaterThan(0)
    expect(compareVersions('2.0', '1.9')).toBeGreaterThan(0)
    expect(compareVersions('1.0', '1.0')).toBe(0)
    expect(compareVersions('', '')).toBe(0)
  })

  it('拒绝 slots 非数组与非法槽位名', () => {
    const invalidSlots = { ...makeSchema(), slots: 'oops' } as unknown as BlockSchema
    expect(() => new BlockRegistry().register(invalidSlots)).toThrow(/slots 必须是数组/)

    expect(() =>
      new BlockRegistry().register(
        makeSchema({
          slots: [
            { name: 'Bad-Name', description: '坏槽位', minItems: 0, maxItems: 50, uniqueItems: false },
          ],
        }),
      ),
    ).toThrow(/槽位名/)
  })

  it('has 对未注册版本返回 false', () => {
    const registry = new BlockRegistry()
    registry.register(makeSchema())

    expect(registry.has('hero_banner', '1.0')).toBe(true)
    expect(registry.has('hero_banner', '1.1')).toBe(false)
    expect(registry.has('button_link', '1.0')).toBe(false)
  })
})

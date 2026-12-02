import { describe, expect, it } from 'vitest'
import { BlockDefinitionRegistry } from '../definition-registry'
import type { BlockDefinition } from '../types'
import { makeDefinition, makeSchema } from './helpers'

describe('BlockDefinitionRegistry', () => {
  it('按 type@version 注册、精确查询并列出定义', () => {
    // Arrange
    const registry = new BlockDefinitionRegistry()
    const definition = makeDefinition()

    // Act
    registry.register(definition)

    // Assert
    expect(registry.get('hero_banner', '1.0')).toBe(definition)
    expect(registry.has('hero_banner', '1.0')).toBe(true)
    expect(registry.get('hero_banner', '2.0')).toBeUndefined()
    expect(registry.list()).toHaveLength(1)
    expect(registry.size).toBe(1)
  })

  it('同一 type@version 不可重复注册，registerAll 逐项校验', () => {
    const registry = new BlockDefinitionRegistry()
    registry.registerAll([makeDefinition()])

    expect(() => registry.registerAll([makeDefinition()])).toThrow(/已注册/)
  })

  it('列表支持类型与 deprecated 过滤，latest 返回最高稳定版本', () => {
    // Arrange
    const registry = new BlockDefinitionRegistry()
    registry.registerAll([
      makeDefinition({ version: '1.0', schema: makeSchema({ schema_version: '1.0', deprecated: true }) }),
      makeDefinition({ version: '1.1', schema: makeSchema({ schema_version: '1.1' }) }),
      makeDefinition({
        type: 'button_link',
        version: '2.0',
        schema: makeSchema({ type: 'button_link', schema_version: '2.0' }),
      }),
    ])

    // Act / Assert
    expect(registry.list({ type: 'hero_banner' })).toHaveLength(2)
    expect(registry.list({ includeDeprecated: false })).toHaveLength(2)
    expect(registry.latest('hero_banner')?.version).toBe('1.1')
    expect(registry.latest('unknown')).toBeUndefined()
  })

  it('拒绝定义与 schema 的 type/version 不一致', () => {
    const registry = new BlockDefinitionRegistry()
    const definition = makeDefinition({
      version: '1.0',
      schema: makeSchema({ schema_version: '1.1' }),
    })

    expect(() => registry.register(definition)).toThrow(/不一致/)
  })

  it('拒绝非法 type 与版本号', () => {
    expect(() => new BlockDefinitionRegistry().register(makeDefinition({ type: 'Hero' }))).toThrow(
      /type/,
    )
    expect(() =>
      new BlockDefinitionRegistry().register(
        makeDefinition({ version: '1', schema: makeSchema({ schema_version: '1' }) }),
      ),
    ).toThrow(/版本/)
  })

  it('defaults 必须是对象且符合 config_schema', () => {
    const invalidObject = { ...makeDefinition(), defaults: null } as unknown as BlockDefinition
    expect(() => new BlockDefinitionRegistry().register(invalidObject)).toThrow(/defaults 必须是对象/)

    const invalidSchema = makeSchema({
      config_schema: {
        type: 'object',
        additionalProperties: false,
        required: ['title'],
        properties: { title: { type: 'string' } },
      },
    })
    expect(() =>
      new BlockDefinitionRegistry().register(
        makeDefinition({ schema: invalidSchema, defaults: { subtitle: '缺少标题' } }),
      ),
    ).toThrow(/defaults 不符合/)
  })

  it('dataRequirement 必须声明合法 source 与 limit', () => {
    const missingSource = {
      ...makeDefinition(),
      dataRequirement: { source: '' },
    } as BlockDefinition
    expect(() => new BlockDefinitionRegistry().register(missingSource)).toThrow(/source/)

    const invalidLimit = {
      ...makeDefinition(),
      dataRequirement: { source: 'collection', limit: 1.5 },
    } as BlockDefinition
    expect(() => new BlockDefinitionRegistry().register(invalidLimit)).toThrow(/limit/)

    const invalidCollection = {
      ...makeDefinition(),
      dataRequirement: { source: 'collection', collection: 42 },
    } as unknown as BlockDefinition
    expect(() => new BlockDefinitionRegistry().register(invalidCollection)).toThrow(/collection/)

    const valid = makeDefinition({
      dataRequirement: { source: 'collection', collection: 'articles', limit: 6 },
    })
    expect(() => new BlockDefinitionRegistry().register(valid)).not.toThrow()
  })

  it('缺少 View 或 Edit 组件时拒绝注册', () => {
    const definition = { ...makeDefinition(), view: undefined } as unknown as BlockDefinition
    expect(() => new BlockDefinitionRegistry().register(definition)).toThrow(/view 与 edit/)
  })
})

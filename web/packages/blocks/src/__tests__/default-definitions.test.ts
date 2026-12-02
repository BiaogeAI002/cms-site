import { describe, expect, it } from 'vitest'
import { BLOCK_DEFINITIONS, defaultBlockDefinitions } from '../default-definitions'
import { validateBlockConfig } from '../validate-config'

describe('默认区块定义', () => {
  it('注册六个可新建区块类型与一个向后兼容类型，全部提供合法 schema 与默认配置', () => {
    const types = [...new Set(BLOCK_DEFINITIONS.map((definition) => definition.type))].sort()

    expect(types).toEqual([
      'button_link',
      'footer',
      'hero_banner',
      'image',
      'list',
      'navigation',
      'rich_text',
    ])
    expect(defaultBlockDefinitions.size).toBe(BLOCK_DEFINITIONS.length)

    for (const definition of BLOCK_DEFINITIONS) {
      expect(definition.schema.type).toBe(definition.type)
      expect(definition.schema.schema_version).toBe(definition.version)
      expect(validateBlockConfig(definition.schema, definition.defaults)).toEqual([])
    }
  })

  it('每个类型都有非 deprecated 的最新版本，hero_banner 的 1.0 仍可读', () => {
    for (const type of ['footer', 'hero_banner', 'image', 'list', 'navigation', 'rich_text']) {
      const latest = defaultBlockDefinitions.latest(type)
      expect(latest?.schema.deprecated).toBe(false)
    }

    expect(defaultBlockDefinitions.get('hero_banner', '1.0')?.schema.deprecated).toBe(true)
    expect(defaultBlockDefinitions.latest('hero_banner')?.version).toBe('1.1')
    // button_link 仅用于旧 actions 槽位渲染，不出现在新建列表。
    expect(defaultBlockDefinitions.get('button_link', '1.0')).toBeDefined()
    expect(defaultBlockDefinitions.latest('button_link')).toBeUndefined()
  })

  it('只有列表区块声明动态取数', () => {
    const dynamicTypes = BLOCK_DEFINITIONS.filter(
      (definition) => definition.dataRequirement !== null,
    ).map((definition) => definition.type)

    expect(dynamicTypes).toEqual(['list'])
  })
})

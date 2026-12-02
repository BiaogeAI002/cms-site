import { describe, expect, it } from 'vitest'
import { BlockDefinitionRegistry } from '../definition-registry'
import { defaultBlockDefinitions } from '../default-definitions'
import { validateBlockTree } from '../validate-tree'
import { makeDefinition, makeSchema } from './helpers'

function hero(id: string, config: Record<string, unknown> = { title: '标题' }) {
  return {
    id,
    type: 'hero_banner',
    schema_version: '1.1',
    config,
    slots: {},
  }
}

describe('validateBlockTree', () => {
  it('合法区块树返回空问题列表', () => {
    expect(
      validateBlockTree(
        [
          hero('hero-1'),
          { id: 'list-1', type: 'list', schema_version: '1.0', config: {}, slots: {} },
        ],
        defaultBlockDefinitions,
      ),
    ).toEqual([])
  })

  it('报告损坏区块、未知类型与 config 错误', () => {
    const issues = validateBlockTree(
      [
        null,
        { id: 'no-type', config: {}, slots: {} },
        { id: 'unknown', type: 'carousel', schema_version: '9.9', config: {}, slots: {} },
        hero('bad-config', { title: 42 }),
      ],
      defaultBlockDefinitions,
    )

    expect(issues.map((issue) => [issue.code, issue.path])).toEqual([
      ['invalid-block', 'blocks[0]'],
      ['invalid-block', 'blocks[1]'],
      ['unknown-type', 'blocks[2]'],
      ['invalid-config', 'blocks[3].config.title'],
    ])
  })

  it('校验页面内区块 id 唯一', () => {
    const issues = validateBlockTree([hero('same'), hero('same')], defaultBlockDefinitions)

    expect(issues).toHaveLength(1)
    expect(issues[0]?.code).toBe('duplicate-id')
    expect(issues[0]?.path).toBe('blocks[1]')
  })

  it('校验槽位声明、类型与子区块 config', () => {
    // Arrange：hero_banner@1.0 只声明 actions 槽位，且只允许 button_link。
    const legacyHero = {
      id: 'legacy',
      type: 'hero_banner',
      schema_version: '1.0',
      config: { title: '旧首页' },
      slots: {
        actions: [
          { id: 'button-1', type: 'button_link', schema_version: '1.0', config: { label: '联系', href: '/contact' }, slots: {} },
          { id: 'wrong', type: 'image', schema_version: '1.0', config: { src: '/a.svg', alt: 'a' }, slots: {} },
        ],
        unknown_slot: [],
      },
    }

    // Act
    const issues = validateBlockTree([legacyHero], defaultBlockDefinitions)

    // Assert
    expect(issues.map((issue) => issue.code)).toEqual(
      expect.arrayContaining(['disallowed-type', 'invalid-slots']),
    )
    expect(issues.some((issue) => issue.path.includes('slots.actions[1]'))).toBe(true)
    expect(issues.some((issue) => issue.path.includes('slots.unknown_slot'))).toBe(true)
  })

  it('校验单槽位数量上限', () => {
    const children = Array.from({ length: 51 }, (_, index) => ({
      id: `button-${index}`,
      type: 'button_link',
      schema_version: '1.0',
      config: { label: `按钮 ${index}`, href: '/' },
      slots: {},
    }))
    const legacyHero = {
      id: 'legacy',
      type: 'hero_banner',
      schema_version: '1.0',
      config: { title: '旧首页' },
      slots: { actions: children },
    }

    const issues = validateBlockTree([legacyHero], defaultBlockDefinitions)

    expect(issues.map((issue) => issue.code)).toContain('too-many-slot-items')
  })

  it('槽位值不是数组时报告 invalid-slots', () => {
    const legacyHero = {
      id: 'legacy',
      type: 'hero_banner',
      schema_version: '1.0',
      config: { title: '旧首页' },
      slots: { actions: 'oops' },
    }

    const issues = validateBlockTree([legacyHero], defaultBlockDefinitions)

    expect(issues[0]?.code).toBe('invalid-slots')
  })

  it('超过嵌套深度上限后停止递归', () => {
    // Arrange：注册一个允许自身作为子区块的容器类型。
    const registry = new BlockDefinitionRegistry()
    const container = makeDefinition({
      schema: makeSchema({
        config_schema: { type: 'object' },
        slots: [{ name: 'children', description: '子区块', minItems: 0, maxItems: 50, uniqueItems: false }],
      }),
    })
    registry.register(container)

    const nested = (depth: number): Record<string, unknown> => ({
      id: `node-${depth}`,
      type: 'hero_banner',
      schema_version: '1.0',
      config: {},
      slots: depth === 0 ? {} : { children: [nested(depth - 1)] },
    })

    // Act
    const issues = validateBlockTree([nested(7)], registry)

    // Assert
    expect(issues.some((issue) => issue.code === 'too-deep')).toBe(true)
  })

  it('单页区块数量超过 200 时只报告一次', () => {
    const blocks = Array.from({ length: 201 }, (_, index) => hero(`block-${index}`))

    const issues = validateBlockTree(blocks, defaultBlockDefinitions)

    expect(issues.filter((issue) => issue.code === 'too-many-blocks')).toHaveLength(1)
  })

  it('支持自定义上限，便于测试与小型页面复用', () => {
    const registry = new BlockDefinitionRegistry()
    registry.register(makeDefinition())

    expect(
      validateBlockTree([hero('a'), hero('b')], registry, { maxBlocks: 1 }).map(
        (issue) => issue.code,
      ),
    ).toEqual(['unknown-type', 'too-many-blocks'])
  })
})

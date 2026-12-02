import { mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import BlockRenderer from '../components/BlockRenderer.vue'
import { defaultBlockDefinitions } from '../default-definitions'
import { BlockDefinitionRegistry } from '../definition-registry'
import type { BlockNode } from '../types'
import { makeDefinition, makeSchema } from './helpers'

function heroBlock(overrides: Partial<BlockNode> = {}): BlockNode {
  return {
    id: 'hero-1',
    type: 'hero_banner',
    schema_version: '1.0',
    config: { title: '欢迎' },
    slots: {},
    ...overrides,
  }
}

describe('未知区块降级', () => {
  it('管理端渲染可见安全占位，不抛错也不白屏', () => {
    // Arrange / Act
    const wrapper = mount(BlockRenderer, {
      props: {
        mode: 'admin',
        block: {
          id: 'unknown-1',
          type: 'carousel',
          schema_version: '9.9',
          config: {},
          slots: {},
        },
      },
    })

    // Assert
    expect(wrapper.find('[data-testid="unknown-block"]').exists()).toBe(true)
    expect(wrapper.text()).toContain('未知区块')
    expect(wrapper.text()).toContain('carousel@9.9')
    expect(wrapper.attributes('data-cms-degraded-block')).toBeUndefined()
    const section = wrapper.find('[data-testid="unknown-block"]')
    expect(section.attributes('data-cms-degraded-block')).toBe('carousel@9.9')
    expect(section.attributes('data-cms-degraded-reason')).toBe('unknown-type')
  })

  it('公开站点输出机器可识别的降级标记而不暴露内部提示', () => {
    const wrapper = mount(BlockRenderer, {
      props: {
        mode: 'site',
        block: { id: 'unknown-1', type: 'carousel', schema_version: '9.9', config: {}, slots: {} },
      },
    })

    const marker = wrapper.find('[data-testid="degraded-block"]')
    expect(marker.exists()).toBe(true)
    expect(marker.attributes('data-cms-degraded-block')).toBe('carousel@9.9')
    expect(marker.attributes('data-cms-degraded-reason')).toBe('unknown-type')
    expect(marker.attributes('hidden')).toBeDefined()
    expect(wrapper.text()).toBe('')
  })

  it('已注册区块正常渲染，未注册的子区块单独降级', () => {
    // Arrange：只注册父区块，子区块 button_link 刻意不注册。
    const registry = new BlockDefinitionRegistry()
    registry.register(
      makeDefinition({
        schema: makeSchema({
          slots: [
            {
              name: 'actions',
              description: '动作区',
              allowed_types: ['button_link'],
              minItems: 0,
              maxItems: 50,
              uniqueItems: false,
            },
          ],
        }),
      }),
    )

    // Act
    const wrapper = mount(BlockRenderer, {
      props: {
        definitions: registry,
        mode: 'admin',
        block: heroBlock({
          slots: {
            actions: [
              {
                id: 'button-1',
                type: 'button_link',
                schema_version: '1.0',
                config: {},
                slots: {},
              },
            ],
          },
        }),
      },
    })

    // Assert
    expect(wrapper.find('.stub-view').exists()).toBe(true)
    expect(wrapper.findAll('[data-testid="unknown-block"]')).toHaveLength(1)
    expect(wrapper.text()).toContain('button_link@1.0')
  })

  it('超过最大嵌套深度时停止递归并渲染降级占位', () => {
    const wrapper = mount(BlockRenderer, {
      props: { block: heroBlock(), depth: 6, maxDepth: 5, mode: 'admin' },
    })

    expect(wrapper.find('[data-testid="unknown-block"]').text()).toContain('嵌套超过')
  })

  it('缺少 type 与版本的损坏数据按 invalid-block 降级', () => {
    const wrapper = mount(BlockRenderer, {
      props: { block: { config: { title: '缺少标识' } }, mode: 'admin' },
    })

    expect(wrapper.text()).toContain('unknown@unknown')
    expect(wrapper.find('[data-testid="unknown-block"]').text()).toContain('缺少 type')
  })

  it('config 与 slots 类型损坏时不影响同页其他内容', () => {
    const registry = new BlockDefinitionRegistry()
    registry.register(makeDefinition())

    const wrapper = mount(BlockRenderer, {
      props: {
        definitions: registry,
        block: { id: 'bad-1', type: 'hero_banner', schema_version: '1.0', config: 'oops', slots: [] },
      },
    })

    expect(wrapper.find('.stub-view').exists()).toBe(true)
    expect(wrapper.text()).toContain('stub')
  })
})

describe('区块数据注入', () => {
  it('按区块 id 把解析结果注入 View', () => {
    // Arrange：真实列表区块从 data 映射中读取 { items }。
    const block: BlockNode = {
      id: 'list-1',
      type: 'list',
      schema_version: '1.0',
      config: { title: '动态', layout: 'stack', empty_text: '空' },
      slots: {},
    }

    // Act
    const wrapper = mount(BlockRenderer, {
      props: {
        block,
        definitions: defaultBlockDefinitions,
        data: { 'list-1': { items: [{ title: '第一条', description: '摘要' }] } },
      },
    })

    // Assert
    expect(wrapper.text()).toContain('动态')
    expect(wrapper.text()).toContain('第一条')
    expect(wrapper.text()).not.toContain('空')
  })

  it('没有 id 的区块不会误取其他区块的数据', () => {
    const wrapper = mount(BlockRenderer, {
      props: {
        block: { type: 'list', schema_version: '1.0', config: { empty_text: '暂无动态' } },
        definitions: defaultBlockDefinitions,
        data: { 'list-1': { items: [{ title: '不应出现' }] } },
      },
    })

    expect(wrapper.text()).toContain('暂无动态')
    expect(wrapper.text()).not.toContain('不应出现')
  })

  it('嵌套槽位继续传递同一份数据映射', () => {
    // Arrange：父区块提供一个命名槽位，子区块从整页数据中按自身 id 取值。
    const registry = new BlockDefinitionRegistry()
    registry.register(
      makeDefinition({
        schema: makeSchema({
          slots: [{ name: 'children', description: '子区块', minItems: 0, maxItems: 50, uniqueItems: false }],
        }),
      }),
    )
    registry.register(defaultBlockDefinitions.get('list', '1.0')!)

    // Act
    const wrapper = mount(BlockRenderer, {
      props: {
        definitions: registry,
        block: {
          id: 'parent-1',
          type: 'hero_banner',
          schema_version: '1.0',
          config: {},
          slots: {
            children: [
              { id: 'list-child', type: 'list', schema_version: '1.0', config: {}, slots: {} },
            ],
          },
        },
        data: { 'list-child': { items: [{ title: '子区块条目' }] } },
      },
    })

    // Assert
    expect(wrapper.find('[data-slot="children"]').exists()).toBe(true)
    expect(wrapper.text()).toContain('子区块条目')
  })
})


describe('降级上报', () => {
  it('未知区块向注入的 reporter 上报原因、端与区块信息', () => {
    const report = vi.fn()

    mount(BlockRenderer, {
      props: {
        mode: 'site',
        slotName: 'articles',
        degradationReporter: { report },
        block: {
          id: 'unknown-1',
          type: 'carousel',
          schema_version: '9.9',
          config: {},
          slots: {},
        },
      },
    })

    expect(report).toHaveBeenCalledTimes(1)
    expect(report).toHaveBeenCalledWith({
      reason: 'unknown-type',
      mode: 'site',
      blockId: 'unknown-1',
      type: 'carousel',
      version: '9.9',
      slot: 'articles',
    })
  })

  it('子区块类型不在 allowed_types 时降级并上报槽位名', () => {
    // Arrange：hero_banner@1.0 的 actions 槽位只允许 button_link。
    const report = vi.fn()
    const legacyHero: BlockNode = {
      id: 'legacy-hero',
      type: 'hero_banner',
      schema_version: '1.0',
      config: { title: '旧首页' },
      slots: {
        actions: [
          { id: 'wrong-child', type: 'image', schema_version: '1.0', config: {}, slots: {} },
        ],
      },
    }

    // Act
    const wrapper = mount(BlockRenderer, {
      props: {
        block: legacyHero,
        definitions: defaultBlockDefinitions,
        mode: 'admin',
        degradationReporter: { report },
      },
    })

    // Assert
    expect(wrapper.find('[data-testid="unknown-block"]').text()).toContain('槽位允许范围')
    expect(report).toHaveBeenCalledWith({
      reason: 'disallowed-type',
      mode: 'admin',
      blockId: 'wrong-child',
      type: 'image',
      version: '1.0',
      slot: 'actions',
    })
  })

  it('正常区块不产生降级上报', () => {
    const report = vi.fn()

    mount(BlockRenderer, {
      props: {
        definitions: defaultBlockDefinitions,
        block: {
          id: 'hero-ok',
          type: 'hero_banner',
          schema_version: '1.1',
          config: { title: '正常' },
          slots: {},
        },
        degradationReporter: { report },
      },
    })

    expect(report).not.toHaveBeenCalled()
  })
})

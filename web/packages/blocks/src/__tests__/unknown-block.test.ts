import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import BlockRenderer from '../components/BlockRenderer.vue'
import { HERO_BANNER_SCHEMA } from '../builtin-schemas'
import { BlockRegistry } from '../registry'
import type { BlockNode } from '../types'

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
  it('未注册类型渲染安全占位，不抛错也不白屏', () => {
    const wrapper = mount(BlockRenderer, {
      props: {
        block: {
          id: 'unknown-1',
          type: 'carousel',
          schema_version: '9.9',
          config: {},
          slots: {},
        },
      },
    })

    expect(wrapper.find('[data-testid="unknown-block"]').exists()).toBe(true)
    expect(wrapper.text()).toContain('未知区块')
    expect(wrapper.text()).toContain('carousel@9.9')
  })

  it('已注册区块正常渲染，未注册的子区块单独降级', () => {
    // Arrange：只注册父区块，子区块 button_link 刻意不注册。
    const registry = new BlockRegistry()
    registry.register(HERO_BANNER_SCHEMA)

    // Act
    const wrapper = mount(BlockRenderer, {
      props: {
        registry,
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
    expect(wrapper.text()).toContain('欢迎')
    expect(wrapper.find('[data-slot="actions"]').exists()).toBe(true)
    expect(wrapper.findAll('[data-testid="unknown-block"]')).toHaveLength(1)
    expect(wrapper.text()).toContain('button_link@1.0')
  })

  it('超过最大嵌套深度时停止递归并渲染降级占位', () => {
    const wrapper = mount(BlockRenderer, {
      props: {
        block: heroBlock(),
        depth: 6,
        maxDepth: 5,
      },
    })

    expect(wrapper.find('[data-testid="unknown-block"]').exists()).toBe(true)
    expect(wrapper.text()).toContain('嵌套超过')
  })

  it('缺少 type 与版本的损坏数据不崩溃', () => {
    const wrapper = mount(BlockRenderer, {
      props: { block: { config: { title: '缺少标识' } } },
    })

    expect(wrapper.find('[data-testid="unknown-block"]').exists()).toBe(true)
    expect(wrapper.text()).toContain('unknown@unknown')
  })
})

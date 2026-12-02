import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import ButtonLinkEdit from '../../blocks/button-link/Edit.vue'
import ButtonLinkView from '../../blocks/button-link/View.vue'
import { buttonLinkBlock } from '../../blocks/button-link'
import { defaultBlockDefinitions } from '../../default-definitions'
import { validateBlockConfig } from '../../validate-config'
import type { BlockNode } from '../../types'

const block: BlockNode = {
  id: 'button-1',
  type: 'button_link',
  schema_version: '1.0',
  config: {},
  slots: {},
}

describe('button_link 兼容区块', () => {
  it('注册为 deprecated 兼容类型，不出现在新建列表且默认配置合法', () => {
    expect(buttonLinkBlock.schema.deprecated).toBe(true)
    expect(defaultBlockDefinitions.get('button_link', '1.0')).toBeDefined()
    expect(defaultBlockDefinitions.latest('button_link')).toBeUndefined()
    expect(validateBlockConfig(buttonLinkBlock.schema, buttonLinkBlock.defaults)).toEqual([])
  })

  it('渲染安全链接与 primary/secondary 样式', () => {
    const wrapper = mount(ButtonLinkView, {
      props: { block, config: { label: '联系我们', href: '/contact', variant: 'secondary' } },
    })

    const anchor = wrapper.find('a')
    expect(anchor.text()).toBe('联系我们')
    expect(anchor.attributes('href')).toBe('/contact')
    expect(anchor.classes()).toContain('cms-button-link__anchor--secondary')
  })

  it('危险链接不进入 DOM，但保留可见标签', () => {
    const wrapper = mount(ButtonLinkView, {
      props: { block, config: { label: '点我', href: 'javascript:alert(1)' } },
    })

    expect(wrapper.find('a').exists()).toBe(false)
    expect(wrapper.text()).toContain('点我')
    expect(wrapper.find('[data-cms-degraded-link]').exists()).toBe(true)
  })

  it('空标签渲染占位文案', () => {
    const wrapper = mount(ButtonLinkView, { props: { block, config: {} } })

    expect(wrapper.text()).toContain('按钮链接缺失')
  })

  it('Edit 通过 schema 回传配置', async () => {
    const wrapper = mount(ButtonLinkEdit, {
      props: { block, schema: buttonLinkBlock.schema, config: { label: '旧', href: '/' } },
    })

    await wrapper.find('input[type="text"]').setValue('新按钮')
    const emitted = wrapper.emitted('update:config')?.[0]?.[0] as Record<string, unknown>
    expect(emitted.label).toBe('新按钮')
  })
})

import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import Button from '../components/Button.vue'

describe('Button', () => {
  it('默认渲染 primary 中号按钮并输出插槽内容', () => {
    // Arrange / Act
    const wrapper = mount(Button, { slots: { default: '保存' } })

    // Assert
    expect(wrapper.text()).toBe('保存')
    expect(wrapper.classes()).toEqual(
      expect.arrayContaining(['cms-button', 'cms-button--primary', 'cms-button--md']),
    )
    expect(wrapper.attributes('type')).toBe('button')
  })

  it('点击时向父组件抛出 click 事件', async () => {
    const wrapper = mount(Button, {
      props: { variant: 'secondary' },
      slots: { default: '取消' },
    })

    await wrapper.trigger('click')

    expect(wrapper.emitted('click')).toHaveLength(1)
    expect(wrapper.emitted('click')?.[0]?.[0]).toBeInstanceOf(MouseEvent)
    expect(wrapper.classes()).toContain('cms-button--secondary')
  })

  it('禁用态不抛出 click 事件', async () => {
    const wrapper = mount(Button, {
      props: { disabled: true },
      slots: { default: '不可用' },
    })

    await wrapper.trigger('click')

    expect(wrapper.emitted('click')).toBeUndefined()
    expect(wrapper.attributes('disabled')).toBeDefined()
  })
})

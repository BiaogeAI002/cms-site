import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import NavigationEdit from '../../blocks/navigation/Edit.vue'
import NavigationView from '../../blocks/navigation/View.vue'
import { navigationBlock, navigationSchema } from '../../blocks/navigation'
import { validateBlockConfig } from '../../validate-config'
import type { BlockNode } from '../../types'

const block: BlockNode = {
  id: 'nav-1',
  type: 'navigation',
  schema_version: '1.0',
  config: {},
  slots: {},
}

const config = {
  brand: '澄明科技',
  aria_label: '主导航',
  items: [
    { label: '首页', href: '/' },
    { label: '关于', href: '/about' },
    { label: '危险', href: 'javascript:alert(1)' },
    { label: '', href: '/empty' },
  ],
}

describe('navigation 区块', () => {
  it('默认配置合法且不声明取数需求', () => {
    expect(navigationSchema.schema_version).toBe('1.0')
    expect(navigationBlock.dataRequirement).toBeNull()
    expect(validateBlockConfig(navigationSchema, navigationBlock.defaults)).toEqual([])
  })

  it('渲染品牌与安全链接，过滤危险或空链接', () => {
    const wrapper = mount(NavigationView, { props: { block, config } })

    expect(wrapper.find('.cms-navigation__brand').text()).toBe('澄明科技')
    expect(wrapper.find('nav').attributes('aria-label')).toBe('主导航')
    const links = wrapper.findAll('.cms-navigation__nav a')
    expect(links).toHaveLength(2)
    expect(links[1]?.attributes('href')).toBe('/about')
  })

  it('缺少品牌与链接时使用安全默认值', () => {
    const wrapper = mount(NavigationView, { props: { block, config: {} } })

    expect(wrapper.find('.cms-navigation__brand').text()).toBe('站点名称')
    expect(wrapper.findAll('.cms-navigation__nav a')).toHaveLength(0)
  })

  it('Edit 生成品牌字段与链接编辑器，并回传配置', async () => {
    // Arrange
    const wrapper = mount(NavigationEdit, {
      props: { block, schema: navigationSchema, config },
    })

    // Act：修改品牌
    await wrapper.find('input[type="text"]').setValue('新品牌')
    let emitted = wrapper.emitted('update:config')?.at(-1)?.[0] as Record<string, unknown>
    expect(emitted.brand).toBe('新品牌')

    // Act：修改第一个链接文字
    await wrapper.findAll('[data-field="label"]')[0]!.setValue('主页')
    emitted = wrapper.emitted('update:config')?.at(-1)?.[0] as Record<string, unknown>
    expect((emitted.items as { label: string }[])[0]?.label).toBe('主页')

    // Act：新增链接
    await wrapper.findAll('button').find((item) => item.text() === '添加链接')!.trigger('click')
    emitted = wrapper.emitted('update:config')?.at(-1)?.[0] as Record<string, unknown>
    expect(emitted.items).toHaveLength(5)

    // Act：删除第一条链接
    await wrapper.findAll('button').find((item) => item.text() === '删除')!.trigger('click')
    emitted = wrapper.emitted('update:config')?.at(-1)?.[0] as Record<string, unknown>
    expect(emitted.items).toHaveLength(3)
  })
})

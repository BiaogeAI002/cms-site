import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import LinkListEditor from '../components/LinkListEditor.vue'

const items = [
  { label: '首页', href: '/' },
  { label: '关于', href: '/about' },
]

describe('LinkListEditor', () => {
  it('编辑单个链接时保留其他项', async () => {
    const wrapper = mount(LinkListEditor, { props: { items } })

    await wrapper.findAll('[data-field="label"]')[0]!.setValue('主页')

    const emitted = wrapper.emitted('update:items')?.[0]?.[0] as typeof items
    expect(emitted).toEqual([
      { label: '主页', href: '/' },
      { label: '关于', href: '/about' },
    ])
  })

  it('添加与删除链接', async () => {
    const wrapper = mount(LinkListEditor, { props: { items } })

    await wrapper.findAll('button').find((item) => item.text() === '添加链接')!.trigger('click')
    let emitted = wrapper.emitted('update:items')?.at(-1)?.[0] as typeof items
    expect(emitted).toHaveLength(3)

    await wrapper.findAll('button').find((item) => item.text() === '删除')!.trigger('click')
    emitted = wrapper.emitted('update:items')?.at(-1)?.[0] as typeof items
    expect(emitted).toEqual([{ label: '关于', href: '/about' }])
  })

  it('删除中间项时保留前后值和顺序', async () => {
    const wrapper = mount(LinkListEditor, {
      props: {
        items: [
          { label: '一', href: '/1' },
          { label: '二', href: '/2' },
          { label: '三', href: '/3' },
        ],
      },
    })

    await wrapper.findAll('button')[1]!.trigger('click')

    const emitted = wrapper.emitted('update:items')?.[0]?.[0] as typeof items
    expect(emitted).toEqual([
      { label: '一', href: '/1' },
      { label: '三', href: '/3' },
    ])
  })

  it('空列表显示提示', () => {
    const wrapper = mount(LinkListEditor, { props: { items: [] } })

    expect(wrapper.text()).toContain('还没有链接')
    expect(wrapper.findAll('[data-testid="link-item"]')).toHaveLength(0)
  })
})

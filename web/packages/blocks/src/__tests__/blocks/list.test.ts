import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import ListEdit from '../../blocks/list/Edit.vue'
import ListView from '../../blocks/list/View.vue'
import { listBlock, listSchema } from '../../blocks/list'
import { validateBlockConfig } from '../../validate-config'
import type { BlockNode } from '../../types'

const block: BlockNode = { id: 'list-1', type: 'list', schema_version: '1.0', config: {}, slots: {} }

describe('list 区块', () => {
  it('声明 collection 取数需求且默认配置合法', () => {
    expect(listSchema.schema_version).toBe('1.0')
    expect(listBlock.dataRequirement).toEqual({
      source: 'collection',
      collection: 'articles',
      limit: 6,
    })
    expect(validateBlockConfig(listSchema, listBlock.defaults)).toEqual([])
  })

  it('渲染注入的 { items }，保留安全链接并丢弃危险链接', () => {
    const wrapper = mount(ListView, {
      props: {
        block,
        config: { title: '最新动态', layout: 'stack', empty_text: '暂无' },
        data: {
          items: [
            { title: '新闻一', description: '摘要一', href: '/news/1' },
            { title: '新闻二', href: 'javascript:alert(1)' },
            { title: '', description: '无标题应丢弃' },
          ],
        },
      },
    })

    const items = wrapper.findAll('li')
    expect(items).toHaveLength(2)
    expect(wrapper.classes()).toContain('cms-list')
    expect(wrapper.find('ul').classes()).toContain('cms-list__items--stack')
    expect(items[0]?.find('a').attributes('href')).toBe('/news/1')
    expect(items[1]?.find('a').exists()).toBe(false)
    expect(items[1]?.text()).toContain('新闻二')
  })

  it('兼容 resolver 直接返回数组', () => {
    const wrapper = mount(ListView, {
      props: { block, config: {}, data: [{ title: '数组条目' }] },
    })

    expect(wrapper.text()).toContain('数组条目')
  })

  it('没有数据时显示配置的空状态文案', () => {
    const wrapper = mount(ListView, {
      props: { block, config: { empty_text: '暂无动态' }, data: { items: 'bad' } },
    })

    expect(wrapper.text()).toBe('暂无动态')
  })

  it('Edit 展示取数说明与当前预览条数', () => {
    const wrapper = mount(ListEdit, {
      props: {
        block,
        schema: listSchema,
        config: { title: '最新动态' },
        data: { items: [{ title: '一' }, { title: '二' }] },
      },
    })

    expect(wrapper.text()).toContain('BlockDataResolver')
    expect(wrapper.text()).toContain('当前预览数据：2 条')
  })

  it('Edit 在没有数据时显示 0 条', () => {
    const wrapper = mount(ListEdit, {
      props: { block, schema: listSchema, config: {}, data: 'oops' },
    })

    expect(wrapper.text()).toContain('当前预览数据：0 条')
  })
})

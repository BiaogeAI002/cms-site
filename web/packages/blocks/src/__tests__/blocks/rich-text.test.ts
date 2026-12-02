import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import RichTextEdit from '../../blocks/rich-text/Edit.vue'
import RichTextView from '../../blocks/rich-text/View.vue'
import { richTextBlock, richTextSchema } from '../../blocks/rich-text'
import { validateBlockConfig } from '../../validate-config'
import type { BlockNode } from '../../types'

const block: BlockNode = {
  id: 'rich-1',
  type: 'rich_text',
  schema_version: '1.0',
  config: {},
  slots: {},
}

describe('rich_text 区块', () => {
  it('默认配置合法且不声明取数需求', () => {
    expect(richTextSchema.schema_version).toBe('1.0')
    expect(richTextBlock.dataRequirement).toBeNull()
    expect(validateBlockConfig(richTextSchema, richTextBlock.defaults)).toEqual([])
  })

  it('按段落、小标题与合并后的列表渲染结构化内容', () => {
    const wrapper = mount(RichTextView, {
      props: {
        block,
        config: {
          blocks: [
            { kind: 'heading', text: '我们如何工作' },
            { kind: 'paragraph', text: '第一段' },
            { kind: 'list_item', text: '条目一' },
            { kind: 'list_item', text: '条目二' },
            { kind: 'paragraph', text: '第二段' },
          ],
        },
      },
    })

    expect(wrapper.find('h2').text()).toBe('我们如何工作')
    expect(wrapper.findAll('p.cms-rich-text__paragraph')).toHaveLength(2)
    expect(wrapper.findAll('ul.cms-rich-text__list li')).toHaveLength(2)
  })

  it('过滤损坏条目，空内容显示占位文案', () => {
    const wrapper = mount(RichTextView, {
      props: {
        block,
        config: {
          blocks: [
            { kind: 'unknown', text: '忽略' },
            { kind: 'paragraph', text: '   ' },
            null,
            { kind: 'paragraph', text: 42 },
          ],
        },
      },
    })

    expect(wrapper.text()).toBe('暂无正文内容。')
  })

  it('blocks 不是数组时安全降级', () => {
    const wrapper = mount(RichTextView, { props: { block, config: { blocks: 'oops' } } })

    expect(wrapper.text()).toBe('暂无正文内容。')
  })

  it('Edit 支持新增、修改、切换类型与删除段落', async () => {
    // Arrange
    const wrapper = mount(RichTextEdit, {
      props: {
        block,
        schema: richTextSchema,
        config: {
          blocks: [
            { kind: 'paragraph', text: '第一段' },
            { kind: 'list_item', text: '列表项' },
          ],
        },
      },
    })

    // Act：修改第一段文字
    await wrapper.findAll('textarea')[0]!.setValue('修改后的段落')
    let emitted = wrapper.emitted('update:config')?.at(-1)?.[0] as Record<string, unknown>
    expect((emitted.blocks as { text: string }[])[0]?.text).toBe('修改后的段落')

    // Act：切换类型
    await wrapper.findAll('select')[0]!.setValue('heading')
    emitted = wrapper.emitted('update:config')?.at(-1)?.[0] as Record<string, unknown>
    expect((emitted.blocks as { kind: string }[])[0]?.kind).toBe('heading')

    // Act：新增段落
    const addButton = wrapper.findAll('button').find((item) => item.text() === '添加段落')!
    await addButton.trigger('click')
    emitted = wrapper.emitted('update:config')?.at(-1)?.[0] as Record<string, unknown>
    expect(emitted.blocks).toHaveLength(3)

    // Act：删除第一段
    const removeButton = wrapper.findAll('button').find((item) => item.text() === '删除')!
    await removeButton.trigger('click')
    emitted = wrapper.emitted('update:config')?.at(-1)?.[0] as Record<string, unknown>
    expect(emitted.blocks).toHaveLength(1)
  })

  it('损坏的 blocks 输入在编辑器中按空列表处理', () => {
    const wrapper = mount(RichTextEdit, {
      props: { block, schema: richTextSchema, config: { blocks: 'oops' } },
    })

    expect(wrapper.text()).toContain('还没有内容')
  })
})

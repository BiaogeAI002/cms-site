import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import SchemaForm from '../components/SchemaForm.vue'

const schema = {
  type: 'object',
  required: ['title', 'enabled'],
  properties: {
    title: { type: 'string', title: '标题' },
    body: { type: 'string', format: 'textarea', title: '正文', description: '支持多行' },
    mode: { type: 'string', enum: ['a', 'b'], title: '模式' },
    enabled: { type: 'boolean', title: '启用' },
    priority: { type: 'integer', title: '优先级' },
    tags: { type: 'array', items: { type: 'string' }, title: '标签' },
    meta: { type: 'object', title: '对象' },
    unknown: { type: 'weird', title: '未知类型' },
  },
}

describe('SchemaForm', () => {
  it('只渲染简单字段，并跳过数组、对象与未知类型', () => {
    const wrapper = mount(SchemaForm, {
      props: { schema, modelValue: { title: '旧标题', enabled: true } },
    })

    expect(wrapper.find('#cms-field-title').exists()).toBe(true)
    expect(wrapper.find('#cms-field-body').exists()).toBe(true)
    expect(wrapper.find('#cms-field-mode').exists()).toBe(true)
    expect(wrapper.find('#cms-field-enabled').exists()).toBe(true)
    expect(wrapper.find('#cms-field-priority').exists()).toBe(true)
    expect(wrapper.find('#cms-field-tags').exists()).toBe(false)
    expect(wrapper.find('#cms-field-meta').exists()).toBe(false)
    expect(wrapper.find('#cms-field-unknown').exists()).toBe(false)
    expect(wrapper.text()).toContain('支持多行')
    expect(wrapper.find('label[for="cms-field-title"]').text()).toContain('*')
  })

  it('文本、文本域、下拉、复选与数字输入回传新对象', async () => {
    // Arrange
    const wrapper = mount(SchemaForm, {
      props: {
        schema,
        modelValue: { title: '旧标题', mode: 'a', enabled: false, priority: 1 },
        idPrefix: 'block-1',
      },
    })

    // Act / Assert：文本
    await wrapper.find('#block-1-title').setValue('新标题')
    expect(wrapper.emitted('update:modelValue')?.at(-1)?.[0]).toMatchObject({ title: '新标题' })

    // Act / Assert：文本域
    await wrapper.find('#block-1-body').setValue('正文内容')
    expect(wrapper.emitted('update:modelValue')?.at(-1)?.[0]).toMatchObject({ body: '正文内容' })

    // Act / Assert：下拉
    await wrapper.find('#block-1-mode').setValue('b')
    expect(wrapper.emitted('update:modelValue')?.at(-1)?.[0]).toMatchObject({ mode: 'b' })

    // Act / Assert：复选
    const checkbox = wrapper.find('#block-1-enabled')
    ;(checkbox.element as HTMLInputElement).checked = true
    await checkbox.trigger('change')
    expect(wrapper.emitted('update:modelValue')?.at(-1)?.[0]).toMatchObject({ enabled: true })

    // Act / Assert：数字
    await wrapper.find('#block-1-priority').setValue('7')
    expect(wrapper.emitted('update:modelValue')?.at(-1)?.[0]).toMatchObject({ priority: 7 })
  })

  it('清空输入时删除对应键，数字非法值不写入', async () => {
    const wrapper = mount(SchemaForm, {
      props: {
        schema,
        modelValue: { title: '旧标题', priority: 3 },
        idPrefix: 'form',
      },
    })

    await wrapper.find('#form-title').setValue('')
    let emitted = wrapper.emitted('update:modelValue')?.at(-1)?.[0] as Record<string, unknown>
    expect('title' in emitted).toBe(false)

    // type=number 的输入框在 jsdom 中会把非法文本清空，等同于清空字段。
    await wrapper.find('#form-priority').setValue('')
    emitted = wrapper.emitted('update:modelValue')?.at(-1)?.[0] as Record<string, unknown>
    expect('priority' in emitted).toBe(false)
  })

  it('没有可生成字段时显示提示', () => {
    const wrapper = mount(SchemaForm, {
      props: {
        schema: { type: 'object', properties: { tags: { type: 'array' } } },
        modelValue: {},
      },
    })

    expect(wrapper.text()).toContain('没有可由 schema 自动生成的简单字段')
  })

  it('schema 缺少 properties 时安全返回空表单', () => {
    const wrapper = mount(SchemaForm, { props: { schema: {}, modelValue: {} } })

    expect(wrapper.find('.cms-schema-form').exists()).toBe(true)
  })

  it('非字符串枚举值不会生成可选下拉项', () => {
    const wrapper = mount(SchemaForm, {
      props: {
        schema: { type: 'object', properties: { mode: { type: 'string', enum: [1, 2] } } },
        modelValue: {},
      },
    })

    expect(wrapper.findAll('option')).toHaveLength(1)
  })
})

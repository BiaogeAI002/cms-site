import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import ImageEdit from '../../blocks/image/Edit.vue'
import ImageView from '../../blocks/image/View.vue'
import { imageBlock, imageSchema } from '../../blocks/image'
import { validateBlockConfig } from '../../validate-config'
import type { BlockNode } from '../../types'

const block: BlockNode = { id: 'image-1', type: 'image', schema_version: '1.0', config: {}, slots: {} }

describe('image 区块', () => {
  it('默认配置合法且不声明取数需求', () => {
    expect(imageSchema.schema_version).toBe('1.0')
    expect(imageBlock.dataRequirement).toBeNull()
    expect(validateBlockConfig(imageSchema, imageBlock.defaults)).toEqual([])
  })

  it('渲染图片、替代文本、图注与安全跳转', () => {
    const wrapper = mount(ImageView, {
      props: {
        block,
        config: {
          src: '/media/team.png',
          alt: '团队合影',
          caption: '2026 年团队合影',
          href: 'https://example.com/about',
        },
      },
    })

    const image = wrapper.find('img')
    expect(image.attributes('src')).toBe('/media/team.png')
    expect(image.attributes('alt')).toBe('团队合影')
    expect(wrapper.find('figcaption').text()).toBe('2026 年团队合影')
    expect(wrapper.find('a').attributes('href')).toBe('https://example.com/about')
  })

  it('图片地址无效时显示可见占位；链接不安全时省略外链', () => {
    const wrapper = mount(ImageView, {
      props: {
        block,
        config: { src: 'javascript:alert(1)', alt: '损坏图片', href: 'javascript:alert(1)' },
      },
    })

    expect(wrapper.find('img').exists()).toBe(false)
    expect(wrapper.text()).toContain('图片地址无效或缺失')
    expect(wrapper.find('a').exists()).toBe(false)
    expect(wrapper.find('[role="img"]').attributes('aria-label')).toBe('损坏图片')
  })

  it('Edit 通过 schema 生成字段并回传配置', async () => {
    const wrapper = mount(ImageEdit, {
      props: {
        block,
        schema: imageSchema,
        config: { src: '/media/team.png', alt: '团队' },
      },
    })

    const firstInput = wrapper.find('input[type="text"]')
    await firstInput.setValue('/media/new.png')

    const emitted = wrapper.emitted('update:config')?.[0]?.[0] as Record<string, unknown>
    expect(emitted.src).toBe('/media/new.png')
  })
})

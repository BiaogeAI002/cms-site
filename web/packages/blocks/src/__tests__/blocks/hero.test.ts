import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import HeroEdit from '../../blocks/hero/Edit.vue'
import HeroView from '../../blocks/hero/View.vue'
import {
  heroBannerBlock,
  heroBannerSchema,
  legacyHeroBannerBlock,
} from '../../blocks/hero'
import { defaultBlockDefinitions } from '../../default-definitions'
import { validateBlockConfig } from '../../validate-config'
import type { BlockNode } from '../../types'

const block: BlockNode = {
  id: 'hero-1',
  type: 'hero_banner',
  schema_version: '1.1',
  config: {},
  slots: {},
}

describe('hero_banner 区块', () => {
  it('注册定义声明 1.1 版本、默认配置合法且无取数需求', () => {
    expect(heroBannerSchema.type).toBe('hero_banner')
    expect(heroBannerSchema.schema_version).toBe('1.1')
    expect(heroBannerBlock.version).toBe('1.1')
    expect(heroBannerBlock.dataRequirement).toBeNull()
    expect(validateBlockConfig(heroBannerSchema, heroBannerBlock.defaults)).toEqual([])
  })

  it('旧版本 1.0 保留为 deprecated，仍可渲染；latest 只返回 1.1', () => {
    expect(legacyHeroBannerBlock.version).toBe('1.0')
    expect(legacyHeroBannerBlock.schema.deprecated).toBe(true)
    expect(defaultBlockDefinitions.get('hero_banner', '1.0')).toBeDefined()
    expect(defaultBlockDefinitions.latest('hero_banner')?.version).toBe('1.1')
  })

  it('渲染标题、副标题、安全链接与图片', () => {
    const wrapper = mount(HeroView, {
      props: {
        block,
        config: {
          title: '  企业首页  ',
          subtitle: '副标题',
          cta_label: '联系我们',
          cta_href: '/contact',
          image_url: '/media/hero.svg',
          align: 'center',
        },
      },
    })

    expect(wrapper.find('h1').text()).toBe('企业首页')
    expect(wrapper.text()).toContain('副标题')
    expect(wrapper.find('a').attributes('href')).toBe('/contact')
    expect(wrapper.find('img').attributes('src')).toBe('/media/hero.svg')
    expect(wrapper.classes()).toContain('cms-hero--center')
  })

  it('危险链接与图片地址不会进入 DOM', () => {
    const wrapper = mount(HeroView, {
      props: {
        block,
        config: { title: '安全', cta_label: '点我', cta_href: 'javascript:alert(1)', image_url: 'data:text/html,x' },
      },
    })

    expect(wrapper.find('a').exists()).toBe(false)
    expect(wrapper.find('img').exists()).toBe(false)
  })

  it('缺少标题时回退到安全占位标题', () => {
    const wrapper = mount(HeroView, { props: { block, config: {} } })

    expect(wrapper.find('h1').text()).toBe('未命名首屏')
  })

  it('Edit 通过 schema 自动生成表单并回传配置', async () => {
    const wrapper = mount(HeroEdit, {
      props: { block, schema: heroBannerSchema, config: { title: '旧标题' } },
    })

    const titleInput = wrapper.find('input[type="text"]')
    await titleInput.setValue('新标题')

    const emitted = wrapper.emitted('update:config')?.[0]?.[0] as Record<string, unknown>
    expect(emitted.title).toBe('新标题')
  })
})

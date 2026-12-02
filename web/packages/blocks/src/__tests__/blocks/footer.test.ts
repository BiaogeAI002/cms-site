import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import FooterEdit from '../../blocks/footer/Edit.vue'
import FooterView from '../../blocks/footer/View.vue'
import { footerBlock, footerSchema } from '../../blocks/footer'
import { validateBlockConfig } from '../../validate-config'
import type { BlockNode } from '../../types'

const block: BlockNode = {
  id: 'footer-1',
  type: 'footer',
  schema_version: '1.0',
  config: {},
  slots: {},
}

const config = {
  copyright: '© 2026 澄明科技',
  links: [
    { label: '隐私政策', href: '/privacy' },
    { label: '坏链接', href: 'javascript:alert(1)' },
  ],
}

describe('footer 区块', () => {
  it('默认配置合法且不声明取数需求', () => {
    expect(footerSchema.schema_version).toBe('1.0')
    expect(footerBlock.dataRequirement).toBeNull()
    expect(validateBlockConfig(footerSchema, footerBlock.defaults)).toEqual([])
  })

  it('渲染版权与安全链接', () => {
    const wrapper = mount(FooterView, { props: { block, config } })

    expect(wrapper.find('.cms-footer__copyright').text()).toBe('© 2026 澄明科技')
    const links = wrapper.findAll('.cms-footer__links a')
    expect(links).toHaveLength(1)
    expect(links[0]?.attributes('href')).toBe('/privacy')
  })

  it('缺少版权文案时回退到默认文案', () => {
    const wrapper = mount(FooterView, { props: { block, config: {} } })

    expect(wrapper.find('.cms-footer__copyright').text()).toBe('版权所有')
    expect(wrapper.find('nav').exists()).toBe(false)
  })

  it('Edit 生成版权字段与链接编辑器，并回传配置', async () => {
    const wrapper = mount(FooterEdit, {
      props: { block, schema: footerSchema, config },
    })

    await wrapper.find('input[type="text"]').setValue('© 2027 新公司')
    let emitted = wrapper.emitted('update:config')?.at(-1)?.[0] as Record<string, unknown>
    expect(emitted.copyright).toBe('© 2027 新公司')

    await wrapper.findAll('[data-field="href"]')[0]!.setValue('/terms')
    emitted = wrapper.emitted('update:config')?.at(-1)?.[0] as Record<string, unknown>
    expect((emitted.links as { href: string }[])[0]?.href).toBe('/terms')
  })
})

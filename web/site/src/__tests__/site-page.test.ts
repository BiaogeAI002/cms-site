import { mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import { defaultBlockDefinitions, type BlockInstance } from '@cms/blocks'
import App from '../App.vue'
import { createDemoBlock, DEMO_PAGE_BLOCKS, loadDemoPage } from '../demo-page'

describe('公开站点页面装配', () => {
  it('演示页面加载后包含六类区块与列表 mock 数据', async () => {
    const { blocks, data } = await loadDemoPage()

    expect(blocks).toHaveLength(6)
    expect(data['site-list']).toEqual({
      items: expect.arrayContaining([expect.objectContaining({ title: expect.any(String) })]),
    })
  })

  it('按页面数据顺序渲染区块', () => {
    const wrapper = mount(App, {
      props: {
        blocks: DEMO_PAGE_BLOCKS,
        data: { 'site-list': { items: [{ title: '动态条目' }] } },
      },
    })

    expect(wrapper.text()).toContain('把复杂的内容运营')
    expect(wrapper.text()).toContain('最新动态')
    expect(wrapper.text()).toContain('动态条目')
    expect(wrapper.find('[data-block-type="footer"]').exists()).toBe(true)
  })

  it('未知区块输出站点降级标记并上报 warning 事件，不中断其他区块', () => {
    const report = vi.fn()
    const blocks: BlockInstance[] = [
      {
        id: 'unknown',
        type: 'carousel',
        schema_version: '9.9',
        config: {},
        slots: {},
      },
      {
        id: 'hero',
        type: 'hero_banner',
        schema_version: '1.1',
        config: { title: '仍然渲染的首屏' },
        slots: {},
      },
    ]

    const wrapper = mount(App, {
      props: { blocks, degradationReporter: { report } },
    })

    expect(
      wrapper.find('[data-testid="degraded-block"]').attributes('data-cms-degraded-block'),
    ).toBe('carousel@9.9')
    expect(report).toHaveBeenCalledWith({
      reason: 'unknown-type',
      mode: 'site',
      blockId: 'unknown',
      type: 'carousel',
      version: '9.9',
      slot: undefined,
    })
    expect(wrapper.text()).toContain('仍然渲染的首屏')
    expect(defaultBlockDefinitions.get('hero_banner', '1.1')).toBeDefined()
  })

  it('没有区块时显示空状态', () => {
    const wrapper = mount(App, { props: { blocks: [] } })

    expect(wrapper.text()).toContain('页面还没有区块')
  })
})


describe('演示区块构造', () => {
  it('未知类型明确报错，避免静默生成坏页面数据', () => {
    expect(() => createDemoBlock('missing_type', '1.0', 'block-x', {})).toThrow(
      /缺少区块定义/,
    )
  })
})

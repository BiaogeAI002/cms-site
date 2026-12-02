import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent, h } from 'vue'
import { describe, expect, it } from 'vitest'
import App from './App.vue'
import { router } from './router'

describe('管理端路由与导航', () => {
  it('解析页面、文章、媒体库与 404 路由', () => {
    expect(router.resolve('/').name).toBe('dashboard')
    expect(router.resolve('/pages').name).toBe('pages')
    expect(router.resolve('/pages/page-home/edit').name).toBe('page-editor')
    expect(router.resolve('/articles').name).toBe('articles')
    expect(router.resolve('/articles/new').name).toBe('article-new')
    expect(router.resolve('/articles/a1111111-1111-4111-8111-111111111111/edit').name).toBe(
      'article-editor',
    )
    expect(router.resolve('/media').name).toBe('media')
    expect(router.resolve('/missing').name).toBe('not-found')
  })

  it('导航后同步浏览器标题并渲染对应页面', async () => {
    await router.push('/')
    await router.isReady()
    const wrapper = mount(App, { global: { plugins: [router] } })
    await flushPromises()

    const navText = wrapper.find('nav').text()
    expect(navText).toContain('页面')
    expect(navText).toContain('文章')
    expect(navText).toContain('媒体库')
    expect(document.title).toBe('概览 · CMS 管理端')

    await router.push('/articles')
    await flushPromises()
    expect(document.title).toBe('文章 · CMS 管理端')
    expect(wrapper.text()).toContain('站点：澄明科技')

    await router.push('/media')
    await flushPromises()
    expect(document.title).toBe('媒体库 · CMS 管理端')
    expect(wrapper.findAll('[data-testid="media-item"]').length).toBeGreaterThan(0)

    await router.push('/pages')
    await flushPromises()
    expect(wrapper.text()).toContain('企业官网首页')

    await router.push('/pages/page-home/edit')
    await flushPromises()
    expect(document.title).toBe('页面区块编辑 · CMS 管理端')
    expect(wrapper.text()).toContain('企业官网首页')

    await router.push('/articles/a1111111-1111-4111-8111-111111111111/edit')
    await flushPromises()
    expect(document.title).toBe('文章编辑 · CMS 管理端')
    expect(wrapper.text()).toContain('区块化内容运营的五个实践')

    await router.push('/articles/new')
    await flushPromises()
    expect(document.title).toBe('新建文章 · CMS 管理端')
    expect(wrapper.text()).toContain('新建文章')

    await router.push('/missing')
    await flushPromises()
    expect(document.title).toBe('页面不存在 · CMS 管理端')

    router.addRoute({
      path: '/untitled',
      name: 'untitled',
      component: defineComponent({ render: () => h('div', '无标题页') }),
    })
    await router.push('/untitled')
    await flushPromises()
    expect(document.title).toBe('CMS 管理端')
  })
})

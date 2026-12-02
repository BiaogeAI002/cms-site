import { mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import App from '../App.vue'
import { createNotFoundPageData } from '../data/page-data'
import type { ArticleViewData, ChannelView } from '../data/types'
import type { PageRenderData } from '../pages/page-model'

const article: ArticleViewData = {
  title: '区块化内容运营的五个实践',
  path: '/articles/blocks-practice',
  summary: '从页面装配到发布快照。',
  publishedAt: '2026-01-12T02:00:00Z',
  updatedAt: '2026-01-14T03:00:00Z',
  tags: [{ id: 'tag-1', name: '实践', slug: 'practice' }],
  bodyHtml:
    '<h2>正文小标题</h2><p>正文段落</p><script>alert(1)</script><img src="/media/a.png" onerror="alert(2)">',
  authorName: '林澄',
  coverUrl: '/media/hero.svg',
}

const channel: ChannelView = {
  id: 'channel-1',
  name: '动态',
  slug: 'articles',
  path: '/articles',
  description: '产品进展与实践分享。',
  children: [],
}

const articlePage: PageRenderData = {
  kind: 'article',
  path: '/articles/blocks-practice',
  title: article.title,
  blocks: [],
  data: {},
  article,
}

const channelPage: PageRenderData = {
  kind: 'channel',
  path: '/articles',
  title: '动态',
  blocks: [],
  data: {},
  channel,
  articles: [
    {
      title: article.title,
      path: article.path,
      summary: article.summary,
      publishedAt: article.publishedAt,
      tags: article.tags,
    },
  ],
}

const homePage: PageRenderData = {
  kind: 'home',
  path: '/',
  title: '澄明科技',
  blocks: [
    {
      id: 'hero-1',
      type: 'hero_banner',
      schema_version: '1.1',
      config: { title: '首页标题' },
      slots: {},
    },
    {
      id: 'unknown-1',
      type: 'carousel',
      schema_version: '9.9',
      config: {},
      slots: {},
    },
    {
      id: 'hero-2',
      type: 'hero_banner',
      schema_version: '1.1',
      config: { title: '后续区块' },
      slots: {},
    },
  ],
  data: {},
}

describe('公开站点页面渲染', () => {
  it('首页按顺序渲染区块，未知区块降级不中断', () => {
    const report = vi.fn()
    const wrapper = mount(App, {
      props: { page: homePage, degradationReporter: { report } },
    })

    expect(wrapper.text()).toContain('首页标题')
    expect(wrapper.text()).toContain('后续区块')
    expect(
      wrapper.find('[data-testid="degraded-block"]').attributes('data-cms-degraded-block'),
    ).toBe('carousel@9.9')
    expect(report).toHaveBeenCalledWith({
      reason: 'unknown-type',
      mode: 'site',
      blockId: 'unknown-1',
      type: 'carousel',
      version: '9.9',
      slot: undefined,
    })
  })

  it('没有区块时显示空状态', () => {
    const wrapper = mount(App, {
      props: { page: { ...homePage, blocks: [] } },
    })

    expect(wrapper.text()).toContain('页面还没有区块')
  })

  it('文章页渲染标题、作者、封面、标签与白名单正文', () => {
    const wrapper = mount(App, { props: { page: articlePage } })
    const html = wrapper.html()

    expect(wrapper.find('[data-page="article"]').exists()).toBe(true)
    expect(wrapper.text()).toContain('区块化内容运营的五个实践')
    expect(wrapper.text()).toContain('2026-01-12')
    expect(wrapper.text()).toContain('林澄')
    expect(wrapper.text()).toContain('正文小标题')
    expect(wrapper.text()).toContain('正文段落')
    expect(html).toContain('src="/media/hero.svg"')
    expect(html).not.toContain('alert(1)')
    expect(html).not.toContain('onerror')
    expect(html).toContain('<img src="/media/a.png">')
  })

  it('频道页渲染频道信息与文章列表', () => {
    const wrapper = mount(App, { props: { page: channelPage } })

    expect(wrapper.find('[data-page="channel"]').exists()).toBe(true)
    expect(wrapper.text()).toContain('产品进展与实践分享。')
    expect(wrapper.find('[data-testid="article-list"]').exists()).toBe(true)
    expect(wrapper.find('a[href="/articles/blocks-practice"]').text()).toBe(
      '区块化内容运营的五个实践',
    )
  })

  it('空频道显示空列表提示，缺少描述时不输出描述段落', () => {
    const wrapper = mount(App, {
      props: {
        page: { ...channelPage, channel: { ...channel, description: undefined }, articles: [] },
      },
    })

    expect(wrapper.text()).toContain('暂无文章。')
    expect(wrapper.find('.site-channel__description').exists()).toBe(false)
  })

  it('文章列表渲染标签与摘要，非法链接降级为纯文本', () => {
    const wrapper = mount(App, {
      props: {
        page: {
          ...channelPage,
          articles: [
            {
              title: '外链文章',
              path: 'javascript:alert(1)',
              summary: '摘要',
              publishedAt: '2026-01-12T02:00:00Z',
              tags: [{ id: 'tag-1', name: '实践', slug: 'practice' }],
            },
          ],
        },
      },
    })

    expect(wrapper.find('.article-list__title').element.tagName).toBe('SPAN')
    expect(wrapper.text()).toContain('摘要')
    expect(wrapper.text()).toContain('实践')
  })

  it('文章缺少封面与作者时不渲染对应节点', () => {
    const wrapper = mount(App, {
      props: {
        page: {
          ...articlePage,
          article: { ...article, coverUrl: undefined, authorName: undefined, tags: [] },
        },
      },
    })

    expect(wrapper.find('.site-article__cover').exists()).toBe(false)
    expect(wrapper.find('.site-article__tags').exists()).toBe(false)
    expect(wrapper.text()).not.toContain('林澄')
  })

  it('404 页面不渲染内部错误细节', () => {
    const wrapper = mount(App, { props: { page: createNotFoundPageData('/missing') } })

    expect(wrapper.find('[data-page="not-found"]').exists()).toBe(true)
    expect(wrapper.text()).toContain('页面未找到')
    expect(wrapper.find('a[href="/"]').exists()).toBe(true)
  })

  it('频道/文章数据缺失时回退 404，不白屏', () => {
    const missingArticle = mount(App, {
      props: { page: { ...articlePage, article: undefined } },
    })
    const missingChannel = mount(App, {
      props: { page: { ...channelPage, channel: undefined } },
    })

    expect(missingArticle.find('[data-page="not-found"]').exists()).toBe(true)
    expect(missingChannel.find('[data-page="not-found"]').exists()).toBe(true)
  })

  it('文章正文危险图片地址被丢弃', () => {
    const wrapper = mount(App, {
      props: {
        page: {
          ...articlePage,
          article: { ...article, bodyHtml: '<p><img src="javascript:alert(1)" alt="x"></p>' },
        },
      },
    })

    expect(wrapper.html()).not.toContain('javascript:')
  })
})

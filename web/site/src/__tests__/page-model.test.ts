import { describe, expect, it } from 'vitest'
import fixture from '../../fixtures/demo-release.json'
import { createSnapshotSiteRepository } from '../data/snapshot-repository'
import { parseSnapshotBundle } from '../data/snapshot'
import { buildNotFoundPage, buildPage } from '../pages/page-model'

const repository = createSnapshotSiteRepository(parseSnapshotBundle(fixture))

describe('页面模型构建', () => {
  it('首页装配区块并通过页面层批量注入列表数据', async () => {
    const { page, seo, jsonLd } = await buildPage(repository, '/')

    expect(page.kind).toBe('home')
    expect(page.path).toBe('/')
    expect(page.blocks).toHaveLength(6)
    expect(page.data['site-list']).toEqual({
      items: [
        {
          title: '区块化内容运营的五个实践',
          description: '从页面装配、版本管理到发布快照，梳理可复用的落地方式。',
          href: '/articles/blocks-practice',
        },
        {
          title: '企业官网改版：从模板到组件',
          description: '用受约束的区块协议替代一次性页面开发。',
          href: '/articles/rebuild-with-blocks',
        },
        {
          title: '内容发布的可回滚设计',
          description: '发布批次、快照与回滚指针如何配合。',
          href: '/articles/rollback-design',
        },
        {
          title: '为什么区块 schema 只追加版本',
          description: '已存内容不应因组件升级而失效。',
          href: '/articles/versioning-blocks',
        },
      ],
    })
    expect(seo.title).toBe('澄明科技 · 区块化企业官网')
    expect(seo.ogType).toBe('website')
    expect(jsonLd).toHaveLength(1)
    expect(jsonLd[0]?.['@type']).toBe('Organization')
  })

  it('普通单页与频道页分别解析', async () => {
    const about = await buildPage(repository, '/about')
    expect(about.page.kind).toBe('page')
    expect(about.page.title).toBe('关于澄明科技')
    expect(about.seo.title).toBe('关于澄明科技 | 澄明科技')
    expect(about.seo.description).toBe(
      '澄明科技用受 schema 约束的区块协议搭建企业官网，让内容运营与发布保持一致。',
    )

    const channel = await buildPage(repository, '/articles')
    expect(channel.page.kind).toBe('channel')
    expect(channel.page.channel?.name).toBe('动态')
    expect(channel.page.articles?.map((article) => article.path)).toEqual([
      '/articles/blocks-practice',
      '/articles/rebuild-with-blocks',
      '/articles/rollback-design',
      '/articles/versioning-blocks',
    ])
    expect(channel.seo.description).toBe('产品进展与实践分享。')
  })

  it('文章页输出正文、SEO 与 Article JSON-LD', async () => {
    const { page, seo, jsonLd } = await buildPage(repository, '/articles/blocks-practice/')

    expect(page.kind).toBe('article')
    expect(page.path).toBe('/articles/blocks-practice')
    expect(page.article?.authorName).toBe('林澄')
    expect(page.article?.bodyHtml).toContain('<strong>区块协议</strong>')
    expect(seo.title).toBe('区块化内容运营的五个实践 | 澄明科技')
    expect(seo.ogType).toBe('article')
    expect(seo.canonicalUrl).toBe('https://cms.example.com/articles/blocks-practice')
    expect(jsonLd.map((node) => node['@type'])).toEqual(['Organization', 'Article'])
    expect(jsonLd[1]?.author).toEqual({ '@type': 'Person', name: '林澄' })
  })

  it.each(['/missing', 'https://evil.example.com', '/About', '/articles/..'])(
    '未知或非法路径输出 404：%s',
    async (path) => {
      const { page, seo } = await buildPage(repository, path)

      expect(page.kind).toBe('not-found')
      expect(page.blocks).toEqual([])
      expect(seo.robots).toBe('noindex,nofollow')
      expect(seo.canonicalUrl).toBeUndefined()
    },
  )

  it('404 页面保留请求路径（合法时）用于诊断', () => {
    expect(buildNotFoundPage(repository, '/missing').page.path).toBe('/missing')
    expect(buildNotFoundPage(repository, 'bad path').page.path).toBe('/')
  })

  it('文章缺少封面与作者时视图省略可选字段', async () => {
    const raw = structuredClone(fixture) as Record<string, unknown>
    const items = raw.items as Record<string, unknown>[]
    const article = items[4] as Record<string, unknown>
    delete article.cover_url
    delete article.author_name
    const custom = createSnapshotSiteRepository(parseSnapshotBundle(raw))

    const { page, seo } = await buildPage(custom, '/articles/blocks-practice')

    expect(page.article?.coverUrl).toBeUndefined()
    expect(page.article?.authorName).toBeUndefined()
    expect(seo.ogImageUrl).toBe('https://cms.example.com/media/hero.svg')
  })

  it('没有区块的页面渲染空区块集合，未知区块保持原样等待降级', async () => {
    const raw = structuredClone(fixture) as Record<string, unknown>
    const items = raw.items as Record<string, unknown>[]
    const template = structuredClone(items[3]!) as Record<string, unknown>
    template.slug = 'empty'
    template.path = '/empty'
    template.blocks = []
    items.push(template)
    const landing = structuredClone(items[3]!) as Record<string, unknown>
    landing.slug = 'landing'
    landing.path = '/landing'
    landing.blocks = [{ id: 'carousel-1', type: 'carousel', schema_version: '9.9', config: {}, slots: {} }]
    items.push(landing)
    const custom = createSnapshotSiteRepository(parseSnapshotBundle(raw))

    const empty = await buildPage(custom, '/empty')
    expect(empty.page.kind).toBe('page')
    expect(empty.page.blocks).toEqual([])
    expect(empty.page.data).toEqual({})

    const unknown = await buildPage(custom, '/landing')
    expect(unknown.page.blocks[0]?.type).toBe('carousel')
  })
})

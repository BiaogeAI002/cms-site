import { describe, expect, it } from 'vitest'
import fixture from '../../fixtures/demo-release.json'
import { parseSnapshotBundle } from '../data/snapshot'
import { createSnapshotSiteRepository, sortArticles } from '../data/snapshot-repository'

const bundle = parseSnapshotBundle(fixture)
const repository = createSnapshotSiteRepository(bundle)

describe('发布快照仓储', () => {
  it('按路径查找频道、页面与文章', async () => {
    expect((await repository.findChannelByPath('/articles'))?.name).toBe('动态')
    expect((await repository.findPageByPath('/'))?.title).toBe('澄明科技')
    expect((await repository.findPageByPath('/about'))?.slug).toBe('about')
    expect((await repository.findArticleByPath('/articles/blocks-practice'))?.summary).toBe(
      '从页面装配、版本管理到发布快照，梳理可复用的落地方式。',
    )
    expect(await repository.findPageByPath('/missing')).toBeUndefined()
    expect(await repository.findArticleByPath('/missing')).toBeUndefined()
    expect(await repository.findChannelByPath('/missing')).toBeUndefined()
  })

  it('文章按发布时间倒序返回，支持频道过滤与条数上限', async () => {
    const all = await repository.listArticles()
    expect(all.map((article) => article.slug)).toEqual([
      'blocks-practice',
      'rebuild-with-blocks',
      'rollback-design',
      'versioning-blocks',
    ])

    const limited = await repository.listArticles({ limit: 2 })
    expect(limited).toHaveLength(2)
    expect(limited[0]?.slug).toBe('blocks-practice')

    const channel = await repository.findChannelByPath('/articles')
    const byChannel = await repository.listArticles({ channelId: channel?.id })
    expect(byChannel).toHaveLength(4)

    expect(await repository.listArticles({ channelId: 'other' })).toEqual([])
    expect(await repository.listArticles({ limit: 0 })).toEqual([])
  })

  it('列表页与内容路由覆盖页面和文章', async () => {
    expect(await repository.listPages()).toHaveLength(4)
    expect(await repository.listContentPaths()).toEqual([
      '/',
      '/about',
      '/articles/blocks-practice',
      '/articles/rebuild-with-blocks',
      '/articles/rollback-design',
      '/articles/versioning-blocks',
      '/contact',
      '/privacy',
    ])
    expect((await repository.listChannels()).map((channel) => channel.path)).toEqual(['/articles'])
  })

  it('sitemap 缺省由构建期推导，重定向按来源排序', async () => {
    expect(await repository.getSitemap()).toBeUndefined()
    expect((await repository.listRedirects()).map((item) => item.fromPath)).toEqual(['/old-about'])
  })

  it('同一发布时间按路径排序，保证构建产物可复现', () => {
    const articles = [
      { ...bundle.articles[0]!, path: '/z', publishedAt: '2026-01-01T00:00:00Z' },
      { ...bundle.articles[1]!, path: '/a', publishedAt: '2026-01-01T00:00:00Z' },
      { ...bundle.articles[2]!, path: '/m', publishedAt: '2026-02-01T00:00:00Z' },
    ]
    expect(sortArticles(articles).map((article) => article.path)).toEqual(['/m', '/a', '/z'])
  })

  it('快照提供的 sitemap 直接透出，不再二次推导', async () => {
    const withSitemap = parseSnapshotBundle({
      ...structuredClone(fixture),
      sitemap: {
        site_url: 'https://cms.example.com',
        entries: [
          {
            loc: 'https://cms.example.com/',
            lastmod: '2026-01-20T08:00:00Z',
            changefreq: 'weekly',
            priority: 1,
          },
        ],
      },
    })
    const sitemap = await createSnapshotSiteRepository(withSitemap).getSitemap()
    expect(sitemap?.entries[0]?.loc).toBe('https://cms.example.com/')
  })
})

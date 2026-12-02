import { describe, expect, it } from 'vitest'
import { CONTENT_STATUSES } from './article'
import {
  DEMO_ARTICLES,
  DEMO_CHANNELS,
  DEMO_MEDIA,
  DEMO_SITE,
  DEMO_TAGS,
  getMockArticleRepository,
  getMockCatalogRepository,
  getMockMediaRepository,
} from './demo-content'

describe('M2 演示数据', () => {
  it('提供单站点、三个频道与三个标签', async () => {
    const catalog = getMockCatalogRepository()

    expect((await catalog.listSites()).map((site) => site.id)).toEqual([DEMO_SITE.id])
    expect(await catalog.listChannels()).toHaveLength(DEMO_CHANNELS.length)
    expect(await catalog.listTags()).toHaveLength(DEMO_TAGS.length)
    expect(getMockCatalogRepository()).toBe(catalog)
  })

  it('文章覆盖全部内容状态且正文已序列化', async () => {
    const repository = getMockArticleRepository()
    const result = await repository.list({ site_id: DEMO_SITE.id })

    expect(result.pagination.total).toBe(DEMO_ARTICLES.length)
    expect(new Set(result.items.map((item) => item.status))).toEqual(new Set(CONTENT_STATUSES))
    expect(DEMO_ARTICLES.every((article) => article.body_html.startsWith('<'))).toBe(true)
    expect(getMockArticleRepository()).toBe(repository)
  })

  it('媒体包含图片与 PDF，并使用绝对 URL', async () => {
    const repository = getMockMediaRepository()
    const result = await repository.list()

    expect(result.pagination.total).toBe(DEMO_MEDIA.length)
    expect(result.items.some((item) => item.mime_type === 'application/pdf')).toBe(true)
    expect(result.items.every((item) => item.url.startsWith('http'))).toBe(true)
    expect(getMockMediaRepository()).toBe(repository)
  })

  it('种子媒体带有文章/页面引用，可用于删除保护', () => {
    const repository = getMockMediaRepository()

    expect(repository.references(DEMO_MEDIA[0]!.id)).toContain('文章《区块化内容运营的五个实践》封面')
    expect(repository.references(DEMO_MEDIA[1]!.id)).toContain('页面《企业官网首页》图片区块')
    expect(repository.references(DEMO_MEDIA[2]!.id)).toEqual([])
  })
})

describe('演示数据构造器', () => {
  it('可用显式 origin 生成媒体地址，并在非浏览器环境回退', async () => {
    const { demoMediaUrl } = await import('./demo-content')

    expect(demoMediaUrl('/media/a.png', 'https://cdn.example.com')).toBe(
      'https://cdn.example.com/media/a.png',
    )
    expect(demoMediaUrl('/media/a.png')).toMatch(/^http/)
  })

  it('拒绝引用不存在的频道或标签', async () => {
    const { buildDemoArticle } = await import('./demo-content')
    const base = {
      id: 'a9999999-9999-4999-8999-999999999999',
      title: '测试',
      slug: 'test',
      channelId: DEMO_CHANNELS[0]!.id,
      summary: '',
      status: 'draft' as const,
      revision: 1,
      tagIds: [DEMO_TAGS[0]!.id],
      fragments: [{ kind: 'paragraph' as const, text: '正文' }],
      updatedAt: '2026-12-01T00:00:00.000Z',
    }

    expect(buildDemoArticle(base).path).toBe('/news/test')
    expect(() => buildDemoArticle({ ...base, channelId: 'missing' })).toThrow('不存在的频道')
    expect(() => buildDemoArticle({ ...base, tagIds: ['missing'] })).toThrow('不存在的标签')
  })
})

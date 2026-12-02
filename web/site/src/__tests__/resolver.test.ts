import { describe, expect, it, vi } from 'vitest'
import type { BlockDataRequest } from '@cms/blocks'
import { createSiteBlockDataResolver, isBlockDataMap } from '../data/resolver'
import type { SiteRepository } from '../data/repository'
import type { SiteArticleRecord } from '../data/types'

function article(slug: string, title: string, summary: string, publishedAt: string): SiteArticleRecord {
  return {
    kind: 'article',
    title,
    slug,
    path: `/articles/${slug}`,
    summary,
    bodyHtml: '',
    seo: { noindex: false },
    tags: [],
    publishedAt,
    updatedAt: publishedAt,
  }
}

function createRepository(listArticles: SiteRepository['listArticles']): SiteRepository {
  return {
    site: {
      id: 'site',
      name: '澄明科技',
      domain: 'cms.example.com',
      locale: 'zh-CN',
      navigation: [],
      seoDefaults: {},
      organization: { name: '澄明科技', url: 'https://cms.example.com' },
    },
    listChannels: async () => [],
    findChannelByPath: async () => undefined,
    findPageByPath: async () => undefined,
    findArticleByPath: async () => undefined,
    listPages: async () => [],
    listArticles,
    listContentPaths: async () => [],
    listIndexableContentPaths: async () => [],
    getSitemap: async () => undefined,
    listRedirects: async () => [],
  }
}

function request(blockId: string, requirement: BlockDataRequest['requirement']): BlockDataRequest {
  return { blockId, type: 'list', version: '1.0', requirement }
}

describe('页面级区块取数', () => {
  it('把文章列表映射为列表区块需要的字段', async () => {
    const listArticles = vi.fn(async () => [
      article('a', '文章 A', '摘要 A', '2026-01-01T00:00:00Z'),
      article('b', '文章 B', '摘要 B', '2026-01-02T00:00:00Z'),
    ])
    const resolver = createSiteBlockDataResolver(createRepository(listArticles))

    const data = await resolver.resolveBatch([
      request('list-1', { source: 'collection', collection: 'articles', limit: 6 }),
    ])

    expect(data).toEqual({
      'list-1': {
        items: [
          { title: '文章 A', description: '摘要 A', href: '/articles/a' },
          { title: '文章 B', description: '摘要 B', href: '/articles/b' },
        ],
      },
    })
    expect(listArticles).toHaveBeenCalledWith({ limit: 6 })
  })

  it('忽略其他数据来源与集合，不发起请求', async () => {
    const listArticles = vi.fn(async () => [])
    const resolver = createSiteBlockDataResolver(createRepository(listArticles))

    expect(
      await resolver.resolveBatch([
        request('search', { source: 'search', collection: 'articles' }),
        request('media', { source: 'collection', collection: 'media' }),
      ]),
    ).toEqual({})
    expect(listArticles).not.toHaveBeenCalled()
  })

  it('批量请求分别注入到对应区块 id', async () => {
    const listArticles = vi.fn(async () => [article('a', '文章 A', '摘要 A', '2026-01-01T00:00:00Z')])
    const resolver = createSiteBlockDataResolver(createRepository(listArticles))

    const data = await resolver.resolveBatch([
      request('list-1', { source: 'collection', collection: 'articles' }),
      request('list-2', { source: 'collection', collection: 'articles', limit: 1 }),
    ])

    expect(Object.keys(data)).toEqual(['list-1', 'list-2'])
    expect(listArticles).toHaveBeenCalledTimes(2)
  })

  it('数据形状守卫只接受对象', () => {
    expect(isBlockDataMap({})).toBe(true)
    expect(isBlockDataMap(null)).toBe(false)
    expect(isBlockDataMap([])).toBe(false)
  })
})

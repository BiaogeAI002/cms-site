import { afterEach, describe, expect, it } from 'vitest'
import fixture from '../../fixtures/demo-release.json'
import { parseRedirects, RedirectValidationError } from '../data/redirects'
import {
  loadSnapshotBundle,
  parseSnapshotBundle,
  SnapshotValidationError,
} from '../data/snapshot'

function cloneFixture(): Record<string, unknown> {
  return structuredClone(fixture) as unknown as Record<string, unknown>
}

afterEach(() => {
  delete (globalThis as Record<string, unknown>).__CMS_SITE_SNAPSHOT_JSON__
})

describe('发布快照解析', () => {
  it('归一化演示快照的站点、频道、页面与文章', () => {
    const bundle = parseSnapshotBundle(fixture)

    expect(bundle.releaseId).toBe('demo-release-2026-01')
    expect(bundle.site.name).toBe('澄明科技')
    expect(bundle.site.domain).toBe('cms.example.com')
    expect(bundle.site.navigation.map((item) => item.url)).toEqual([
      '/',
      '/about',
      '/articles',
      '/contact',
    ])
    expect(bundle.channels).toHaveLength(1)
    expect(bundle.pages).toHaveLength(4)
    expect(bundle.articles).toHaveLength(4)
    expect(bundle.articles[0]?.channelId).toBe('00000000-0000-4000-8000-000000000101')
    expect(bundle.redirects).toEqual([
      { fromPath: '/old-about', toPath: '/about', statusCode: 301 },
    ])
    expect(bundle.sitemap).toBeUndefined()
  })

  it('兼容 M3 站点快照的裸导航数组并过滤不安全链接', () => {
    const raw = cloneFixture()
    const site = raw.site as Record<string, unknown>
    site.navigation = [
      { label: '首页', url: '/' },
      { label: '危险', url: 'javascript:alert(1)' },
      { label: '外链', url: 'https://example.com/about' },
      { label: '', url: '/empty' },
    ]
    site.seo_defaults = {
      title_suffix: ' | 澄明科技',
      default_description: '默认描述',
      default_og_image_url: 'javascript:alert(1)',
    }

    const bundle = parseSnapshotBundle(raw)

    expect(bundle.site.navigation).toEqual([
      { id: 'nav-1', label: '首页', url: '/' },
      { id: 'nav-3', label: '外链', url: 'https://example.com/about' },
    ])
    expect(bundle.site.seoDefaults.default_og_image_url).toBeUndefined()
  })

  it('草稿、待审与下线条目不会进入构建快照', () => {
    const raw = cloneFixture()
    const items = raw.items as Record<string, unknown>[]
    const draft = structuredClone(items[3]!) as Record<string, unknown>
    draft.resource_id = 'draft-page'
    draft.slug = 'draft-page'
    draft.path = '/draft-page'
    draft.status = 'draft'
    const pending = structuredClone(items[4]!) as Record<string, unknown>
    pending.resource_id = 'pending-article'
    pending.slug = 'pending-article'
    pending.path = '/articles/pending-article'
    pending.status = 'pending_review'
    items.push(draft, pending, { resource_type: 'media', title: '媒体资源' })

    const bundle = parseSnapshotBundle(raw)

    expect(bundle.pages.map((page) => page.path)).not.toContain('/draft-page')
    expect(bundle.articles.map((article) => article.path)).not.toContain('/articles/pending-article')
    expect(bundle.pages).toHaveLength(4)
    expect(bundle.articles).toHaveLength(4)
  })

  it('区块只保留协议字段，损坏条目交给渲染层降级', () => {
    const raw = cloneFixture()
    const items = raw.items as Record<string, unknown>[]
    const page = items[0] as Record<string, unknown>
    page.blocks = [
      { id: 'known', type: 'hero_banner', schema_version: '1.1', config: { title: '标题' }, slots: {} },
      { id: 'unknown', type: 'carousel', schema_version: '9.9', config: {}, slots: {} },
      { type: 42, schema_version: null, config: 'bad' },
      'not-a-block',
      { id: 'broken-slots', type: 'list', schema_version: '1.0', config: {}, slots: [] },
    ]

    const bundle = parseSnapshotBundle(raw)
    const blocks = bundle.pages[0]?.blocks ?? []

    expect(blocks).toHaveLength(4)
    expect(blocks[1]).toEqual({
      id: 'unknown',
      type: 'carousel',
      schema_version: '9.9',
      config: {},
      slots: {},
    })
    expect(blocks[2]).toEqual({
      id: undefined,
      type: undefined,
      schema_version: undefined,
      config: undefined,
      slots: undefined,
    })
    expect(blocks[3]?.slots).toBeUndefined()
  })

  it('文章可选字段缺失时省略，非法标签被过滤', () => {
    const raw = cloneFixture()
    const items = raw.items as Record<string, unknown>[]
    const article = items[4] as Record<string, unknown>
    delete article.cover_url
    delete article.author_name
    article.tags = [
      { id: 'tag-1', name: '实践', slug: 'practice' },
      { name: '', slug: 'bad' },
      { name: '无 slug', slug: 'BAD SLUG' },
      'nope',
    ]

    const bundle = parseSnapshotBundle(raw)
    const parsed = bundle.articles[0]

    expect(parsed?.coverUrl).toBeUndefined()
    expect(parsed?.authorName).toBeUndefined()
    expect(parsed?.tags).toEqual([{ id: 'tag-1', name: '实践', slug: 'practice' }])
    expect(parsed?.seo.noindex).toBe(false)
  })

  it.each([
    ['缺少 site', (raw: Record<string, unknown>) => delete raw.site],
    ['items 不是数组', (raw: Record<string, unknown>) => (raw.items = {})],
    ['缺少首页快照', (raw: Record<string, unknown>) => {
      raw.items = (raw.items as unknown[]).filter(
        (item) => (item as Record<string, unknown>).path !== '/',
      )
    }],
    ['重复路径', (raw: Record<string, unknown>) => {
      const items = raw.items as Record<string, unknown>[]
      const copy = structuredClone(items[3]!) as Record<string, unknown>
      copy.path = '/'
      items.push(copy)
    }],
    ['非法 slug', (raw: Record<string, unknown>) => {
      ;(raw.items as Record<string, unknown>[])[3]!.slug = 'Bad Slug'
    }],
    ['非法路径', (raw: Record<string, unknown>) => {
      ;(raw.items as Record<string, unknown>[])[3]!.path = 'about'
    }],
    ['非法域名', (raw: Record<string, unknown>) => {
      ;(raw.site as Record<string, unknown>).domain = 'https://bad host'
    }],
    ['缺少组织信息', (raw: Record<string, unknown>) => {
      ;(raw.site as Record<string, unknown>).organization = { name: '澄明科技' }
    }],
    ['组织 URL 非绝对地址', (raw: Record<string, unknown>) => {
      ;(raw.site as Record<string, unknown>).organization = { name: '澄明科技', url: '/about' }
    }],
    ['条目不是对象', (raw: Record<string, unknown>) => {
      ;(raw.items as unknown[]).push('bad')
    }],
    ['频道不是对象', (raw: Record<string, unknown>) => {
      raw.channels = ['bad']
    }],
  ])('非法快照让构建失败：%s', (_name, mutate) => {
    const raw = cloneFixture()
    mutate(raw)

    expect(() => parseSnapshotBundle(raw)).toThrow(SnapshotValidationError)
  })

  it('拒绝保留字 slug、超长 slug 与页面/文章重复 slug', () => {
    const reserved = cloneFixture()
    ;(reserved.items as Record<string, unknown>[])[0]!.slug = 'admin'
    expect(() => parseSnapshotBundle(reserved)).toThrow(/保留字/)

    const reservedArticle = cloneFixture()
    ;(reservedArticle.items as Record<string, unknown>[])[4]!.slug = 'sitemap'
    expect(() => parseSnapshotBundle(reservedArticle)).toThrow(/保留字/)

    const reservedChannel = cloneFixture()
    ;(reservedChannel.channels as Record<string, unknown>[])[0]!.slug = 'media'
    expect(() => parseSnapshotBundle(reservedChannel)).toThrow(/保留字/)

    const tooLong = cloneFixture()
    ;(tooLong.items as Record<string, unknown>[])[3]!.slug = 'a'.repeat(81)
    expect(() => parseSnapshotBundle(tooLong)).toThrow(/80 字符/)

    const duplicateSlug = cloneFixture()
    const page = structuredClone((duplicateSlug.items as Record<string, unknown>[])[3]!) as Record<string, unknown>
    page.path = '/about/blocks-practice'
    page.slug = 'blocks-practice'
    ;(duplicateSlug.items as Record<string, unknown>[]).push(page)
    expect(() => parseSnapshotBundle(duplicateSlug)).toThrow(/slug blocks-practice 同时被/)
  })

  it('路径归一化：折叠重复斜杠、去尾斜杠，并要求最后一段等于 slug', () => {
    const raw = cloneFixture()
    const items = raw.items as Record<string, unknown>[]
    const about = structuredClone(items[3]!) as Record<string, unknown>
    about.title = '团队'
    about.slug = 'team'
    about.path = '//team//'
    items.push(about)
    const bundle = parseSnapshotBundle(raw)
    expect(bundle.pages.find((page) => page.slug === 'team')?.path).toBe('/team')

    const mismatched = cloneFixture()
    ;(mismatched.items as Record<string, unknown>[])[3]!.path = '/privacy-policy'
    expect(() => parseSnapshotBundle(mismatched)).toThrow(/最后一段必须与 slug/)

    const articleRoot = cloneFixture()
    ;(articleRoot.items as Record<string, unknown>[])[4]!.path = '/'
    expect(() => parseSnapshotBundle(articleRoot)).toThrow(/不能是站点根路径/)

    const channelRoot = cloneFixture()
    ;(channelRoot.channels as Record<string, unknown>[])[0]!.path = '/'
    expect(() => parseSnapshotBundle(channelRoot)).toThrow(/不能是站点根路径/)

    const channelSlash = cloneFixture()
    ;(channelSlash.channels as Record<string, unknown>[])[0]!.path = '/articles/'
    expect(parseSnapshotBundle(channelSlash).channels[0]?.path).toBe('/articles')
  })

  it('sitemap 条目校验绝对地址、变更频率与优先级', () => {
    const raw = cloneFixture()
    raw.sitemap = {
      site_url: 'https://cms.example.com',
      entries: [
        {
          loc: 'https://cms.example.com/',
          lastmod: '2026-01-20T08:00:00Z',
          changefreq: 'weekly',
          priority: 1,
        },
      ],
    }
    expect(parseSnapshotBundle(raw).sitemap?.entries).toHaveLength(1)

    for (const entry of [
      { loc: '/relative', lastmod: 'x', changefreq: 'weekly', priority: 1 },
      { loc: 'https://cms.example.com/', lastmod: 'x', changefreq: 'hourly', priority: 1 },
      { loc: 'https://cms.example.com/', lastmod: 'x', changefreq: 'weekly', priority: 2 },
      'bad',
    ]) {
      const invalid = cloneFixture()
      invalid.sitemap = { site_url: 'https://cms.example.com', entries: [entry] }
      expect(() => parseSnapshotBundle(invalid)).toThrow(SnapshotValidationError)
    }
  })

  it('构建期未注入快照时使用仓库演示快照', () => {
    expect(loadSnapshotBundle().pages).toHaveLength(4)
  })

  it('构建期注入的快照优先，非法 JSON 让构建失败', () => {
    ;(globalThis as Record<string, unknown>).__CMS_SITE_SNAPSHOT_JSON__ = JSON.stringify(fixture)
    expect(loadSnapshotBundle().releaseId).toBe('demo-release-2026-01')

    ;(globalThis as Record<string, unknown>).__CMS_SITE_SNAPSHOT_JSON__ = '{not-json'
    expect(() => loadSnapshotBundle()).toThrow(/无法解析/)
  })

  it('频道支持两级树与可选描述', () => {
    const raw = cloneFixture()
    raw.channels = [
      {
        id: 'parent',
        name: '产品',
        slug: 'product',
        path: '/product',
        description: '产品频道',
        children: [
          {
            id: 'child',
            name: '子频道',
            slug: 'child',
            path: '/product/child',
            description: null,
            children: [],
          },
        ],
      },
    ]
    const bundle = parseSnapshotBundle(raw)

    expect(bundle.channels[0]?.description).toBe('产品频道')
    expect(bundle.channels[0]?.children[0]?.path).toBe('/product/child')
    expect(bundle.channels[0]?.children[0]?.description).toBeUndefined()
  })
})

describe('重定向解析', () => {
  it('接受数组与 {items} 两种结构并排序', () => {
    expect(parseRedirects(undefined)).toEqual([])
    expect(parseRedirects([])).toEqual([])
    expect(
      parseRedirects({
        items: [
          { from_path: '/z-old', to_path: '/z', status_code: 301 },
          { from_path: '/a-old', to_path: '/a', status_code: 301 },
        ],
      }).map((item) => item.fromPath),
    ).toEqual(['/a-old', '/z-old'])
  })

  it.each([
    ['非对象', ['bad']],
    ['非法来源', [{ from_path: 'old', to_path: '/new', status_code: 301 }]],
    ['非法目标', [{ from_path: '/old', to_path: '/new?x=1', status_code: 301 }]],
    ['非 301', [{ from_path: '/old', to_path: '/new', status_code: 302 }]],
    ['指向自身', [{ from_path: '/old', to_path: '/old', status_code: 301 }]],
    [
      '重复来源',
      [
        { from_path: '/old', to_path: '/a', status_code: 301 },
        { from_path: '/old', to_path: '/b', status_code: 301 },
      ],
    ],
    [
      '链式跳转',
      [
        { from_path: '/a', to_path: '/b', status_code: 301 },
        { from_path: '/b', to_path: '/c', status_code: 301 },
      ],
    ],
    ['结构不是数组', { items: 'bad' }],
  ])('拒绝非法重定向：%s', (_name, value) => {
    expect(() => parseRedirects(value)).toThrow(RedirectValidationError)
  })
})

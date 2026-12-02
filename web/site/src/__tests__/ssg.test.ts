import { describe, expect, it } from 'vitest'
import fixture from '../../fixtures/demo-release.json'
import type { SiteRepository } from '../data/repository'
import { createSnapshotSiteRepository } from '../data/snapshot-repository'
import { parseSnapshotBundle } from '../data/snapshot'
import { createSiteBuild } from '../ssg/build-site'
import { renderSitemap } from '../ssg/sitemap'

const build = createSiteBuild(createSnapshotSiteRepository(parseSnapshotBundle(fixture)))

function cloneFixture(): Record<string, unknown> {
  return structuredClone(fixture) as unknown as Record<string, unknown>
}

describe('SSG 路由与页面产物', () => {
  it('枚举首页、频道、页面与文章路由', async () => {
    expect(await build.listRoutes()).toEqual([
      '/',
      '/about',
      '/articles',
      '/articles/blocks-practice',
      '/articles/rebuild-with-blocks',
      '/articles/rollback-design',
      '/articles/versioning-blocks',
      '/contact',
      '/privacy',
    ])
  })

  it('首页输出区块正文、SEO head 与页面数据', async () => {
    const rendered = await build.renderRoute('/')

    expect(rendered.html).toContain('data-block-type="navigation"')
    expect(rendered.html).toContain('data-block-type="hero_banner"')
    expect(rendered.html).toContain('最新动态')
    expect(rendered.head).toContain('<title>澄明科技 · 区块化企业官网</title>')
    expect(rendered.head).toContain('rel="canonical" href="https://cms.example.com/"')
    expect(rendered.head).toContain('property="og:type" content="website"')
    expect(rendered.head).toContain('application/ld+json')
    expect(rendered.pageData.kind).toBe('home')
    expect(rendered.locale).toBe('zh-CN')
  })

  it('文章页输出白名单正文与 Article 结构化数据', async () => {
    const rendered = await build.renderRoute('/articles/blocks-practice')

    expect(rendered.html).toContain('data-page="article"')
    expect(rendered.html).toContain('<strong>区块协议</strong>')
    expect(rendered.html).toContain('rel="noopener noreferrer"')
    expect(rendered.head).toContain('property="og:type" content="article"')
    expect(rendered.head).toContain('"@type":"Article"')
    expect(rendered.head).toContain('"author":{"@type":"Person","name":"林澄"}')
  })

  it('未知路径渲染 404，且不输出 canonical', async () => {
    const rendered = await build.renderRoute('/missing')

    expect(rendered.pageData.kind).toBe('not-found')
    expect(rendered.html).toContain('data-page="not-found"')
    expect(rendered.head).toContain('noindex,nofollow')
    expect(rendered.head).not.toContain('rel="canonical"')
  })

  it('未知区块输出降级标记而不是白屏', async () => {
    const raw = cloneFixture()
    const items = raw.items as Record<string, unknown>[]
    const page = structuredClone(items[3]!) as Record<string, unknown>
    page.slug = 'landing'
    page.path = '/landing'
    page.blocks = [
      { id: 'carousel-1', type: 'carousel', schema_version: '9.9', config: {}, slots: {} },
      { id: 'hero-1', type: 'hero_banner', schema_version: '1.1', config: { title: '保留区块' }, slots: {} },
    ]
    items.push(page)
    const customBuild = createSiteBuild(createSnapshotSiteRepository(parseSnapshotBundle(raw)))

    const rendered = await customBuild.renderRoute('/landing')

    expect(rendered.html).toContain('data-cms-degraded-block="carousel@9.9"')
    expect(rendered.html).toContain('保留区块')
  })

  it('快照模式构建全部已发布内容（含 noindex），但 sitemap 排除 noindex', async () => {
    const raw = cloneFixture()
    const items = raw.items as Record<string, unknown>[]
    // fixture 中 /about 是页面、/articles/blocks-practice 是文章；标记 noindex 后仍应生成路由。
    ;(items[1]!.seo as Record<string, unknown>).noindex = true
    ;(items[4]!.seo as Record<string, unknown>).noindex = true
    const customBuild = createSiteBuild(createSnapshotSiteRepository(parseSnapshotBundle(raw)))

    const routes = await customBuild.listRoutes()
    expect(routes).toContain('/about')
    expect(routes).toContain('/articles/blocks-practice')

    const page = await customBuild.renderRoute('/about')
    expect(page.pageData.kind).toBe('page')
    expect(page.head).toContain('content="noindex,follow"')

    const article = await customBuild.renderRoute('/articles/blocks-practice')
    expect(article.pageData.kind).toBe('article')
    expect(article.head).toContain('content="noindex,follow"')

    // content.json 快照模式包含 noindex 页面，但 sitemap 与可索引集合仍排除它们。
    const sitemap = await customBuild.renderSitemap()
    expect(sitemap).not.toContain('https://cms.example.com/about')
    expect(sitemap).not.toContain('https://cms.example.com/articles/blocks-practice')
    expect(sitemap).toContain('https://cms.example.com/contact')
    expect(await customBuild.renderRobots()).toContain('Sitemap: https://cms.example.com/sitemap.xml')
  })

  it('草稿内容不进入路由与产物', async () => {
    const raw = cloneFixture()
    const items = raw.items as Record<string, unknown>[]
    const draft = structuredClone(items[3]!) as Record<string, unknown>
    draft.resource_id = 'draft-page'
    draft.slug = 'draft-page'
    draft.path = '/draft-page'
    draft.status = 'draft'
    items.push(draft)
    const customBuild = createSiteBuild(createSnapshotSiteRepository(parseSnapshotBundle(raw)))

    const routes = await customBuild.listRoutes()
    expect(routes).not.toContain('/draft-page')
    expect(await customBuild.renderSitemap()).not.toContain('/draft-page')
  })
})

describe('SSG sitemap 与 robots', () => {
  it('无公开端 sitemap 时按 spec 默认值推导', async () => {
    const sitemap = await build.renderSitemap()

    expect(sitemap).toContain('<?xml version="1.0" encoding="UTF-8"?>')
    expect(sitemap).toContain(
      '<url><loc>https://cms.example.com/</loc><lastmod>2026-01-20T08:00:00Z</lastmod><changefreq>weekly</changefreq><priority>1.0</priority></url>',
    )
    expect(sitemap).toContain(
      '<url><loc>https://cms.example.com/about</loc><lastmod>2026-01-18T00:00:00Z</lastmod><changefreq>monthly</changefreq><priority>0.8</priority></url>',
    )
    expect(sitemap).toContain(
      '<url><loc>https://cms.example.com/articles/blocks-practice</loc><lastmod>2026-01-14T03:00:00Z</lastmod><changefreq>weekly</changefreq><priority>0.7</priority></url>',
    )
    expect(sitemap).not.toContain('localhost')
  })

  const contentPaths = [
    '/',
    '/about',
    '/articles/blocks-practice',
    '/articles/rebuild-with-blocks',
    '/articles/rollback-design',
    '/articles/versioning-blocks',
    '/contact',
    '/privacy',
  ] as const

  function matchingSitemapEntries() {
    return contentPaths.map((path, index) => ({
      loc: `https://cms.example.com${path === '/' ? '/' : path}`,
      lastmod: `2026-02-0${(index % 9) + 1}T00:00:00Z`,
      changefreq: 'daily' as const,
      priority: 0.5,
    }))
  }

  function buildWithSitemap(entries: readonly unknown[]) {
    const raw = cloneFixture()
    raw.sitemap = {
      site_url: 'https://cms.example.com',
      entries,
    }
    return createSiteBuild(createSnapshotSiteRepository(parseSnapshotBundle(raw)))
  }

  it('公开端 sitemap 与构建路由完全一致时直接使用其条目', async () => {
    const sitemap = await buildWithSitemap(matchingSitemapEntries()).renderSitemap()

    expect(sitemap).toContain('https://cms.example.com/about')
    expect(sitemap).toContain('<changefreq>daily</changefreq>')
    expect(sitemap).toContain('<priority>0.5</priority>')
    expect(sitemap).not.toContain('<priority>1.0</priority>')
  })

  it.each([
    [
      '缺少构建路由',
      () => matchingSitemapEntries().filter((entry) => !entry.loc.endsWith('/about')),
      /缺少 sitemap 条目/,
    ],
    [
      '包含未知路径',
      () => [
        ...matchingSitemapEntries(),
        {
          loc: 'https://cms.example.com/ghost',
          lastmod: '2026-02-01T00:00:00Z',
          changefreq: 'daily',
          priority: 0.5,
        },
      ],
      /不在本次构建的内容路由中/,
    ],
    [
      '使用其他域名',
      () => [
        ...matchingSitemapEntries().slice(1),
        {
          loc: 'https://other.example.com/',
          lastmod: '2026-02-01T00:00:00Z',
          changefreq: 'daily',
          priority: 0.5,
        },
      ],
      /不同源/,
    ],
    [
      '重复登记路径',
      () => [...matchingSitemapEntries(), matchingSitemapEntries()[0]],
      /重复登记/,
    ],
  ])('公开端 sitemap 交叉校验失败：%s', async (_name, entries, expected) => {
    await expect(buildWithSitemap(entries()).renderSitemap()).rejects.toThrow(expected as RegExp)
  })

  it('公开端 sitemap 条目地址无法解析时拒绝构建', async () => {
    const site = parseSnapshotBundle(fixture).site
    const repository: SiteRepository = {
      site,
      listChannels: async () => [],
      findChannelByPath: async () => undefined,
      findPageByPath: async () => undefined,
      findArticleByPath: async () => undefined,
      listPages: async () => [],
      listArticles: async () => [],
      listContentPaths: async () => ['/'],
      listIndexableContentPaths: async () => [],
      getSitemap: async () => ({
        siteUrl: 'https://cms.example.com',
        entries: [
          {
            loc: 'not-a-url',
            lastmod: '2026-01-01T00:00:00Z',
            changefreq: 'weekly',
            priority: 1,
          },
        ],
      }),
      listRedirects: async () => [],
    }

    await expect(renderSitemap(repository)).rejects.toThrow(/不是合法绝对地址/)
  })

  it('noindex 内容不进入派生 sitemap，交叉校验不要求其条目', async () => {
    const raw = cloneFixture()
    const items = raw.items as Record<string, unknown>[]
    ;(items[1]!.seo as Record<string, unknown>).noindex = true
    ;(items[4]!.seo as Record<string, unknown>).noindex = true
    const customBuild = createSiteBuild(createSnapshotSiteRepository(parseSnapshotBundle(raw)))

    const derived = await customBuild.renderSitemap()
    expect(derived).not.toContain('https://cms.example.com/about')
    expect(derived).not.toContain('https://cms.example.com/articles/blocks-practice')
    expect(derived).toContain('https://cms.example.com/')

    // 后端 sitemap 会排除 noindex 内容：只要求可索引路径有条目，不再要求全量内容路径。
    const indexablePaths = contentPaths.filter(
      (path) => path !== '/about' && path !== '/articles/blocks-practice',
    )
    raw.sitemap = {
      site_url: 'https://cms.example.com',
      entries: indexablePaths.map((path) => ({
        loc: `https://cms.example.com${path === '/' ? '/' : path}`,
        lastmod: '2026-02-01T00:00:00Z',
        changefreq: 'weekly',
        priority: 0.5,
      })),
    }
    const withProvided = createSiteBuild(createSnapshotSiteRepository(parseSnapshotBundle(raw)))
    const providedSitemap = await withProvided.renderSitemap()

    expect(providedSitemap).toContain('https://cms.example.com/contact')
    expect(providedSitemap).not.toContain('https://cms.example.com/about')

    // 后端已排除 noindex 内容；provided sitemap 若仍带上 noindex 条目，构建期直接拒绝。
    raw.sitemap = {
      site_url: 'https://cms.example.com',
      entries: [
        ...indexablePaths.map((path) => ({
          loc: `https://cms.example.com${path === '/' ? '/' : path}`,
          lastmod: '2026-02-01T00:00:00Z',
          changefreq: 'weekly',
          priority: 0.5,
        })),
        {
          loc: 'https://cms.example.com/about',
          lastmod: '2026-02-01T00:00:00Z',
          changefreq: 'monthly',
          priority: 0.8,
        },
      ],
    }
    const withNoindexEntry = createSiteBuild(createSnapshotSiteRepository(parseSnapshotBundle(raw)))
    await expect(withNoindexEntry.renderSitemap()).rejects.toThrow(/noindex 内容/)
  })

  it('XML 特殊字符被转义', async () => {
    const raw = cloneFixture()
    const items = raw.items as Record<string, unknown>[]
    const about = items[1] as Record<string, unknown>
    about.updated_at = '2026-01-18T00:00:00Z & <unsafe>'
    const customBuild = createSiteBuild(createSnapshotSiteRepository(parseSnapshotBundle(raw)))
    const sitemap = await customBuild.renderSitemap()

    expect(sitemap).toContain('2026-01-18T00:00:00Z &amp; &lt;unsafe&gt;')
    expect(sitemap).not.toContain('& <unsafe>')
  })

  it('robots.txt 固定包含 sitemap 与三条 Disallow', async () => {
    expect(await build.renderRobots()).toBe(
      [
        'User-agent: *',
        'Disallow: /api/',
        'Disallow: /preview/',
        'Disallow: /admin/',
        'Sitemap: https://cms.example.com/sitemap.xml',
        '',
      ].join('\n'),
    )
  })

  it('redirects.json 输出 M3 同构结构', async () => {
    expect(JSON.parse(await build.renderRedirects())).toEqual([
      { from_path: '/old-about', to_path: '/about', status_code: 301 },
    ])
  })

  it('404 产物使用 noindex 并输出 Organization', async () => {
    const rendered = await build.renderNotFound()

    expect(rendered.pageData.kind).toBe('not-found')
    expect(rendered.head).toContain('noindex,nofollow')
    expect(rendered.head).toContain('"@type":"Organization"')
  })
})

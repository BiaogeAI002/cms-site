import { afterEach, describe, expect, it, vi } from 'vitest'
import { RedirectValidationError } from '../data/redirects'
import {
  createPublicApiSiteRepository,
  PublicApiHomeError,
  type ApiFetch,
  type ApiFetchResponse,
} from '../data/public-api-repository'
import { createSiteBuild } from '../ssg/build-site'

const BASE = 'https://api.cms.example.com'

const sitePayload = {
  id: 'site-1',
  name: '澄明科技',
  domain: 'cms.example.com',
  locale: 'zh-CN',
  navigation: {
    revision: 2,
    items: [
      { id: 'nav-1', label: '首页', url: '/' },
      { id: 'nav-2', label: '动态', url: '/articles' },
    ],
  },
  seo_defaults: { title_suffix: ' | 澄明科技', default_description: '默认描述' },
  organization: { name: '澄明科技', url: 'https://cms.example.com' },
  updated_at: '2026-01-20T08:00:00Z',
}

const channelPayload = {
  id: 'channel-1',
  name: '动态',
  slug: 'articles',
  path: '/articles',
  description: '产品进展',
  children: [
    {
      id: 'channel-2',
      name: '子频道',
      slug: 'child',
      path: '/articles/child',
      description: null,
      children: [],
    },
  ],
}

const homePayload = {
  title: '首页',
  slug: 'home',
  path: '/',
  blocks: [],
  seo: { noindex: false, title: '首页 · 澄明科技' },
  published_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-20T08:00:00Z',
}

const pagePayload = {
  title: '关于澄明科技',
  slug: 'about',
  path: '/about',
  blocks: [
    {
      id: 'block-1',
      type: 'rich_text',
      schema_version: '1.0',
      config: { blocks: [] },
      slots: {},
    },
  ],
  seo: { noindex: false, title: '关于页' },
  published_at: '2026-01-02T00:00:00Z',
  updated_at: '2026-01-18T00:00:00Z',
}

const articlePayload = {
  title: '区块化内容运营的五个实践',
  slug: 'blocks-practice',
  path: '/articles/blocks-practice',
  summary: '从页面装配到发布快照。',
  cover_url: null,
  tags: [{ id: 'tag-1', name: '实践', slug: 'practice' }],
  published_at: '2026-01-12T02:00:00Z',
  body_html: '<p>正文</p>',
  seo: { noindex: false, description: '摘要' },
  updated_at: '2026-01-14T03:00:00Z',
  author_name: '林澄',
}

const sitemapPayload = {
  site_url: 'https://cms.example.com',
  entries: [
    {
      loc: 'https://cms.example.com/',
      lastmod: '2026-01-20T08:00:00Z',
      changefreq: 'weekly',
      priority: 1,
    },
    {
      loc: 'https://cms.example.com/about',
      lastmod: '2026-01-18T00:00:00Z',
      changefreq: 'monthly',
      priority: 0.8,
    },
  ],
}

function createFetch(routes: Readonly<Record<string, { status?: number; body?: unknown }>>): {
  fetchImpl: ApiFetch
  calls: string[]
} {
  const calls: string[] = []
  return {
    calls,
    fetchImpl: async (url: string): Promise<ApiFetchResponse> => {
      calls.push(url)
      const route = routes[url]
      if (!route) return { ok: false, status: 404, json: async () => null }
      return { ok: (route.status ?? 200) < 400, status: route.status ?? 200, json: async () => route.body }
    },
  }
}

const defaultRoutes = {
  [`${BASE}/public/v1/site`]: { body: sitePayload },
  [`${BASE}/public/v1/channels`]: { body: [channelPayload] },
  [`${BASE}/public/v1/home`]: { body: homePayload },
  [`${BASE}/public/v1/pages/about`]: { body: pagePayload },
  [`${BASE}/public/v1/articles/blocks-practice`]: { body: articlePayload },
  [`${BASE}/public/v1/articles?page=1&page_size=100`]: {
    body: {
      items: [articlePayload],
      pagination: { page: 1, page_size: 100, total: 1, total_pages: 1 },
    },
  },
  [`${BASE}/public/v1/articles?channel=%2Farticles&page=1&page_size=100`]: {
    body: {
      items: [articlePayload],
      pagination: { page: 1, page_size: 100, total: 1, total_pages: 1 },
    },
  },
  [`${BASE}/public/v1/articles?channel=%2Farticles%2Fchild&page=1&page_size=100`]: {
    body: {
      items: [articlePayload],
      pagination: { page: 1, page_size: 100, total: 1, total_pages: 1 },
    },
  },
  [`${BASE}/public/v1/sitemap`]: { body: sitemapPayload },
  [`${BASE}/public/v1/redirects`]: {
    body: { items: [{ from_path: '/old-about', to_path: '/about', status_code: 301 }] },
  },
} as const

async function createRepository(routes: Readonly<Record<string, { status?: number; body?: unknown }>> = defaultRoutes) {
  const { fetchImpl, calls } = createFetch(routes)
  const repository = await createPublicApiSiteRepository({ apiBaseUrl: `${BASE}/`, fetchImpl })
  return { repository, calls }
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('公开 API 仓储', () => {
  it('频道树展开为含子频道的列表', async () => {
    const { repository, calls } = await createRepository()

    expect(repository.site.name).toBe('澄明科技')
    expect(repository.site.navigation).toHaveLength(2)
    expect((await repository.listChannels()).map((channel) => channel.path)).toEqual([
      '/articles',
      '/articles/child',
    ])
    expect((await repository.findChannelByPath('/articles'))?.id).toBe('channel-1')
    expect((await repository.findChannelByPath('/articles/child'))?.id).toBe('channel-2')
    expect((await repository.findChannelByPath('/articles/child'))?.description).toBeUndefined()
    expect(calls.filter((url) => url.endsWith('/channels'))).toHaveLength(1)
  })

  it('按 slug 取页面/文章并校验最终路径与请求路径一致', async () => {
    const { repository, calls } = await createRepository()

    const page = await repository.findPageByPath('/about')
    expect(page?.title).toBe('关于澄明科技')
    expect(page?.blocks[0]?.type).toBe('rich_text')

    const article = await repository.findArticleByPath('/articles/blocks-practice')
    expect(article?.authorName).toBe('林澄')
    expect(article?.bodyHtml).toBe('<p>正文</p>')

    const home = await repository.findPageByPath('/')
    expect(home?.path).toBe('/')
    expect(home?.title).toBe('首页')
    expect(calls).toContain(`${BASE}/public/v1/home`)
    expect(await repository.findPageByPath('/missing')).toBeUndefined()
    expect(await repository.findArticleByPath('/articles/missing')).toBeUndefined()
    expect(calls.some((url) => url.includes('/pages/'))).toBe(true)
  })

  it('路径不匹配时不返回内容，避免同一内容出现在多个 URL', async () => {
    const routes = {
      ...defaultRoutes,
      [`${BASE}/public/v1/pages/about`]: { body: { ...pagePayload, path: '/team' } },
    }
    const { repository } = await createRepository(routes)

    expect(await repository.findPageByPath('/about')).toBeUndefined()
  })

  it('文章列表支持频道过滤（含子频道）与条数上限', async () => {
    const { repository, calls } = await createRepository()

    expect(await repository.listArticles()).toHaveLength(1)
    expect(await repository.listArticles({ channelId: 'channel-1' })).toHaveLength(1)
    expect(await repository.listArticles({ channelId: 'channel-2' })).toHaveLength(1)
    expect(await repository.listArticles({ channelId: 'missing' })).toEqual([])
    expect(await repository.listArticles({ limit: 0 })).toEqual([])
    // 频道 slug 仅同级唯一，查询值必须使用全站唯一的 channel.path。
    expect(calls).toContain(`${BASE}/public/v1/articles?channel=%2Farticles&page=1&page_size=100`)
    expect(calls).toContain(
      `${BASE}/public/v1/articles?channel=%2Farticles%2Fchild&page=1&page_size=100`,
    )

    const { repository: limited } = await createRepository({
      ...defaultRoutes,
      [`${BASE}/public/v1/articles?page=1&page_size=5`]: {
        body: {
          items: [articlePayload],
          pagination: { page: 1, page_size: 5, total: 1, total_pages: 1 },
        },
      },
    })
    expect(await limited.listArticles({ limit: 5 })).toHaveLength(1)
  })

  it('无 limit 时按页拉取全部文章，limit 时只请求所需页', async () => {
    const makeItems = (start: number, count: number) =>
      Array.from({ length: count }, (_, offset) => ({
        ...articlePayload,
        slug: `article-${start + offset}`,
        path: `/articles/article-${start + offset}`,
        title: `文章 ${start + offset}`,
      }))
    const firstPage = makeItems(0, 100)
    const secondPage = makeItems(100, 50)
    const routes = {
      ...defaultRoutes,
      [`${BASE}/public/v1/articles?page=1&page_size=100`]: {
        body: {
          items: firstPage,
          pagination: { page: 1, page_size: 100, total: 150, total_pages: 2 },
        },
      },
      [`${BASE}/public/v1/articles?page=2&page_size=100`]: {
        body: {
          items: secondPage,
          pagination: { page: 2, page_size: 100, total: 150, total_pages: 2 },
        },
      },
      [`${BASE}/public/v1/articles?page=1&page_size=25`]: {
        body: {
          items: firstPage.slice(0, 25),
          pagination: { page: 1, page_size: 25, total: 150, total_pages: 6 },
        },
      },
    }

    const { repository, calls } = await createRepository(routes)
    expect(await repository.listArticles()).toHaveLength(150)
    expect(calls.filter((url) => url.includes('/articles?'))).toHaveLength(2)

    const { repository: limited, calls: limitedCalls } = await createRepository(routes)
    expect(await limited.listArticles({ limit: 25 })).toHaveLength(25)
    expect(limitedCalls.filter((url) => url.includes('/articles?'))).toEqual([
      `${BASE}/public/v1/articles?page=1&page_size=25`,
    ])
  })

  it('空路径不发起详情请求，分页超过安全上限时中断构建', async () => {
    const { repository, calls } = await createRepository()
    expect(await repository.findPageByPath('')).toBeUndefined()
    expect(await repository.findArticleByPath('')).toBeUndefined()
    expect(calls.some((url) => url.includes('/pages/') || url.includes('/articles/'))).toBe(false)

    const fullPage = Array.from({ length: 100 }, (_, offset) => ({
      ...articlePayload,
      slug: `article-${offset}`,
      path: `/articles/article-${offset}`,
    }))
    const { fetchImpl } = createFetch({
      ...defaultRoutes,
      [`${BASE}/public/v1/articles?page=1&page_size=100`]: {
        body: {
          items: fullPage,
          pagination: { page: 1, page_size: 100, total: 200, total_pages: 2 },
        },
      },
    })
    const limited = await createPublicApiSiteRepository({
      apiBaseUrl: BASE,
      fetchImpl,
      maxPages: 1,
    })
    await expect(limited.listArticles()).rejects.toThrow(/超过 1 页/)
  })

  it('API 构建路由包含子频道，首页通过 /public/v1/home 装配', async () => {
    const { repository } = await createRepository()
    const build = createSiteBuild(repository)

    expect(await build.listRoutes()).toContain('/articles/child')
    const rendered = await build.renderRoute('/')
    expect(rendered.pageData.kind).toBe('home')
    expect(rendered.pageData.path).toBe('/')
    expect(rendered.head).toContain('rel="canonical" href="https://cms.example.com/"')
  })

  it('API 模式路由来自 sitemap，已排除的 noindex 页面/文章不会进入构建', async () => {
    const hiddenPage = {
      ...pagePayload,
      title: '隐藏页面',
      slug: 'hidden',
      path: '/hidden',
      seo: { noindex: true },
    }
    const hiddenArticle = {
      ...articlePayload,
      title: '隐藏文章',
      slug: 'hidden-article',
      path: '/articles/hidden-article',
      seo: { noindex: true },
    }
    const { repository } = await createRepository({
      ...defaultRoutes,
      [`${BASE}/public/v1/pages/hidden`]: { body: hiddenPage },
      [`${BASE}/public/v1/articles/hidden-article`]: { body: hiddenArticle },
    })
    const build = createSiteBuild(repository)

    // 详情端点仍可按 slug 取到 noindex 内容，但路由清单来自 sitemap，
    // 因此 noindex 页面/文章不会进入 SSG 产物；需要构建时改用 content.json 快照。
    expect((await repository.findPageByPath('/hidden'))?.path).toBe('/hidden')
    expect((await repository.findArticleByPath('/articles/hidden-article'))?.path).toBe(
      '/articles/hidden-article',
    )
    expect(await repository.listContentPaths()).toEqual(['/', '/about'])
    expect(await repository.listIndexableContentPaths()).toEqual(['/', '/about'])
    const routes = await build.listRoutes()
    expect(routes).not.toContain('/hidden')
    expect(routes).not.toContain('/articles/hidden-article')
  })

  it('首页接口 404、非 404 失败或 path 不是 / 时构建显式失败', async () => {
    const missing = await createRepository({
      ...defaultRoutes,
      [`${BASE}/public/v1/home`]: { status: 404 },
    })
    await expect(missing.repository.findPageByPath('/')).rejects.toThrow(PublicApiHomeError)
    await expect(missing.repository.findPageByPath('/')).rejects.toThrow(/未配置首页/)

    const failed = await createRepository({
      ...defaultRoutes,
      [`${BASE}/public/v1/home`]: { status: 500 },
    })
    await expect(failed.repository.findPageByPath('/')).rejects.toThrow(/返回 500/)

    const wrongPath = await createRepository({
      ...defaultRoutes,
      [`${BASE}/public/v1/home`]: { body: { ...homePayload, path: '/about' } },
    })
    await expect(wrongPath.repository.findPageByPath('/')).rejects.toThrow(/path 必须是 \//)
  })

  it('sitemap、重定向与内容路由来自公开端快照', async () => {
    const { repository } = await createRepository()

    expect(await repository.listContentPaths()).toEqual(['/', '/about'])
    expect(await repository.listIndexableContentPaths()).toEqual(['/', '/about'])
    const sitemap = await repository.getSitemap()
    expect(sitemap?.siteUrl).toBe('https://cms.example.com')
    expect(sitemap?.entries).toHaveLength(2)

    const redirects = await repository.listRedirects()
    expect(redirects[0]).toEqual({ fromPath: '/old-about', toPath: '/about', statusCode: 301 })

    // 公开端没有“列出全部页面”的端点，构建期依靠 sitemap 枚举路由。
    expect(await repository.listPages()).toEqual([])
  })

  it('非 404 的失败响应让构建失败', async () => {
    const failed = createFetch({
      ...defaultRoutes,
      [`${BASE}/public/v1/site`]: { status: 500 },
    })
    await expect(
      createPublicApiSiteRepository({ apiBaseUrl: BASE, fetchImpl: failed.fetchImpl }),
    ).rejects.toThrow(/GET \/public\/v1\/site 返回 500/)

    const { repository } = await createRepository({
      ...defaultRoutes,
      [`${BASE}/public/v1/sitemap`]: { status: 503 },
    })
    await expect(repository.listContentPaths()).rejects.toThrow(/返回 503/)
  })

  it('详情接口非 404 失败同样中断构建，非法 sitemap 地址被跳过', async () => {
    const { repository } = await createRepository({
      ...defaultRoutes,
      [`${BASE}/public/v1/articles/blocks-practice`]: { status: 500 },
      [`${BASE}/public/v1/sitemap`]: {
        body: {
          site_url: 'https://cms.example.com',
          entries: [
            ...sitemapPayload.entries,
            {
              loc: 'not-a-url',
              lastmod: '2026-01-20T08:00:00Z',
              changefreq: 'weekly',
              priority: 1,
            },
          ],
        },
      },
    })

    await expect(repository.findArticleByPath('/articles/blocks-practice')).rejects.toThrow(
      /返回 500/,
    )
    expect(await repository.listContentPaths()).toEqual(['/', '/about'])
  })

  it('公开端重定向同样经过重复/链式校验', async () => {
    const { repository: duplicate } = await createRepository({
      ...defaultRoutes,
      [`${BASE}/public/v1/redirects`]: {
        body: {
          items: [
            { from_path: '/old', to_path: '/new', status_code: 301 },
            { from_path: '/old', to_path: '/other', status_code: 301 },
          ],
        },
      },
    })
    await expect(duplicate.listRedirects()).rejects.toThrow(RedirectValidationError)

    const { repository: chained } = await createRepository({
      ...defaultRoutes,
      [`${BASE}/public/v1/redirects`]: {
        body: {
          items: [
            { from_path: '/a', to_path: '/b', status_code: 301 },
            { from_path: '/b', to_path: '/c', status_code: 301 },
          ],
        },
      },
    })
    await expect(chained.listRedirects()).rejects.toThrow(/链式跳转/)
  })

  it('未注入 fetch 实现时使用全局 fetch', async () => {
    const requests: string[] = []
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      requests.push(url)
      return { ok: true, status: 200, json: async () => sitePayload }
    }))

    const repository = await createPublicApiSiteRepository({ apiBaseUrl: BASE })

    expect(repository.site.id).toBe('site-1')
    expect(requests).toEqual([`${BASE}/public/v1/site`])
  })
})

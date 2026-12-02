import type { ApiComponents, paths } from '@cms/api-client'
import type { BlockNode } from '@cms/blocks'
import { flattenChannels } from './channels'
import { parseRedirects } from './redirects'
import type { ArticleQuery, SiteRepository } from './repository'
import type {
  ChannelView,
  SeoMeta,
  SiteArticleRecord,
  SiteConfig,
  SitePageRecord,
  SitemapDocument,
} from './types'

type PublicSitePayload = ApiComponents['schemas']['PublicSite']
type PublicChannelPayload = ApiComponents['schemas']['PublicChannel']
type PublicPagePayload = ApiComponents['schemas']['PublicPage']
type PublicArticlePayload = ApiComponents['schemas']['PublicArticle']
type PublicArticleListPayload = ApiComponents['schemas']['PublicArticleList']
type PublicSitemapPayload = ApiComponents['schemas']['SitemapResponse']
type PublicRedirectListPayload = ApiComponents['schemas']['RedirectList']

/** 首页端点由 PR #26 契约提供，类型取自 @cms/api-client 生成结果。 */
const PUBLIC_HOME_ENDPOINT: keyof paths = '/public/v1/home'

/** 首页接口 404 表示站点未配置首页，构建期必须显式失败而不是产出 404 首页。 */
export class PublicApiHomeError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'PublicApiHomeError'
  }
}

/** 只依赖 fetch 的最小响应形状，便于用假实现做单测且不绑定浏览器环境。 */
export interface ApiFetchResponse {
  readonly ok: boolean
  readonly status: number
  json(): Promise<unknown>
}

export type ApiFetch = (url: string) => Promise<ApiFetchResponse>

export interface PublicApiRepositoryOptions {
  /** 公开端 API 根地址，例如 https://api.example.com；不含 `/public/v1`。 */
  readonly apiBaseUrl: string
  readonly fetchImpl?: ApiFetch
  /** 防御性分页上限，默认 500 页；测试可注入更小值验证异常终止。 */
  readonly maxPages?: number
}

/** 契约上限：分页 page_size 最大 100；全量读取时按页拉取，避免频道页静默截断。 */
const API_PAGE_SIZE = 100
/** 防御性上限，避免分页元数据异常时无限请求。 */
const MAX_API_PAGES = 500

const defaultFetch: ApiFetch = async (url) => fetch(url, { headers: { accept: 'application/json' } })

/**
 * 公开端 API 仓储（实验性）：`/public/v1/*` 就绪后通过 `CMS_PUBLIC_API_BASE_URL` 启用。
 * 端点只返回 active 发布快照，草稿与预览内容不会出现在这里。
 * 首页通过 M4 PR #26 的 `GET /public/v1/home` 解析；频道过滤值使用频道 path。
 *
 * 限流注意：后端 `public_rate_limit` 默认 120 次/分钟，逐路由 SSG 构建会超限（500 页级站点
 * 会直接 429）。整站构建应使用 content.json 发布快照；API 模式仅用于小站点/动态按需页面。
 *
 * 路由限制：API 模式的 listContentPaths 来自 `/public/v1/sitemap`，而 sitemap 已排除 noindex
 * 内容，因此 noindex 页面/文章不会被 SSG 构建。若未来需要构建 noindex 页面，需要额外的路由
 * 来源（后端端点或 content.json），列入 M5 跟进。
 */
export async function createPublicApiSiteRepository(
  options: PublicApiRepositoryOptions,
): Promise<SiteRepository> {
  const baseUrl = options.apiBaseUrl.replace(/\/+$/, '')
  const request = options.fetchImpl ?? defaultFetch
  const sitePayload = await requestJson<PublicSitePayload>(request, baseUrl, '/public/v1/site')
  const site = mapSite(sitePayload)
  const maxPages = options.maxPages ?? MAX_API_PAGES
  let channelsPromise: Promise<readonly ChannelView[]> | undefined
  let sitemapPromise: Promise<PublicSitemapPayload> | undefined

  /** 频道接口返回两级树；仓储契约要求 listChannels 含子频道，这里统一展开并缓存。 */
  const loadChannels = async (): Promise<readonly ChannelView[]> => {
    channelsPromise ??= requestJson<PublicChannelPayload[]>(request, baseUrl, '/public/v1/channels').then(
      (payload) => Object.freeze(flattenChannels(payload.map(mapChannel))),
    )
    return channelsPromise
  }

  const loadSitemap = async (): Promise<PublicSitemapPayload> => {
    sitemapPromise ??= requestJson<PublicSitemapPayload>(request, baseUrl, '/public/v1/sitemap')
    return sitemapPromise
  }

  const loadSitemapPaths = async (): Promise<readonly string[]> => {
    const sitemap = await loadSitemap()
    const paths = new Set<string>()
    for (const entry of sitemap.entries) {
      const path = safePathname(entry.loc)
      if (path) paths.add(path)
    }
    return Object.freeze([...paths].sort())
  }

  /** 首页独立端点：404 说明站点未配置 home_page_id，构建期显式失败。 */
  const loadHomePage = async (): Promise<SitePageRecord> => {
    const response = await request(`${baseUrl}${PUBLIC_HOME_ENDPOINT}`)
    if (response.status === 404) {
      throw new PublicApiHomeError(
        'GET /public/v1/home 返回 404：站点未配置首页，无法构建 path /',
      )
    }
    if (!response.ok) {
      throw new Error(`公开 API 请求失败：GET ${PUBLIC_HOME_ENDPOINT} 返回 ${response.status}`)
    }

    const page = mapPage((await response.json()) as PublicPagePayload)
    if (page.path !== '/') {
      throw new PublicApiHomeError(
        `GET /public/v1/home 返回的 path 必须是 /，实际为 ${page.path}`,
      )
    }
    return page
  }

  return {
    site,
    async listChannels() {
      return loadChannels()
    },
    async findChannelByPath(path: string) {
      const channels = await loadChannels()
      return channels.find((channel) => channel.path === path)
    },
    async findPageByPath(path: string) {
      if (path === '/') return loadHomePage()
      const slug = slugFromPath(path)
      if (!slug) return undefined
      const payload = await requestOptional<PublicPagePayload>(
        request,
        baseUrl,
        `/public/v1/pages/${encodeURIComponent(slug)}`,
      )
      if (!payload) return undefined
      const page = mapPage(payload)
      return page.path === path ? page : undefined
    },
    async findArticleByPath(path: string) {
      const slug = slugFromPath(path)
      if (!slug) return undefined
      const payload = await requestOptional<PublicArticlePayload>(
        request,
        baseUrl,
        `/public/v1/articles/${encodeURIComponent(slug)}`,
      )
      if (!payload) return undefined
      const article = mapArticle(payload)
      return article.path === path ? article : undefined
    },
    async listPages() {
      // 公开端没有“列出全部页面”的端点；sitemap 已覆盖页面地址，构建期优先使用它。
      return []
    },
    async listArticles(query: ArticleQuery = {}) {
      const requestedLimit = query.limit
      if (requestedLimit !== undefined && requestedLimit <= 0) return Object.freeze([])

      // 子频道同样需要参与过滤：loadChannels 已包含两级树中的全部节点。
      let channelPath: string | undefined
      if (query.channelId) {
        const channel = (await loadChannels()).find((item) => item.id === query.channelId)
        if (!channel) return Object.freeze([])
        // 频道 slug 只在同级唯一；公开端按 path 去歧义，查询值直接用 channel.path。
        channelPath = channel.path
      }

      const pageSize = requestedLimit !== undefined ? Math.min(requestedLimit, API_PAGE_SIZE) : API_PAGE_SIZE
      const results: SiteArticleRecord[] = []

      for (let page = 1; page <= maxPages; page += 1) {
        const params = new URLSearchParams()
        if (channelPath) params.set('channel', channelPath)
        params.set('page', String(page))
        params.set('page_size', String(pageSize))
        const payload = await requestJson<PublicArticleListPayload>(
          request,
          baseUrl,
          `/public/v1/articles?${params.toString()}`,
        )
        results.push(...payload.items.map(mapArticleSummary))

        if (requestedLimit !== undefined && results.length >= requestedLimit) {
          return Object.freeze(results.slice(0, requestedLimit))
        }
        const totalPages = readTotalPages(payload)
        const lastPage = payload.items.length < pageSize || (totalPages !== undefined && page >= totalPages)
        if (lastPage) return Object.freeze(results)
      }

      throw new Error(`公开 API 文章分页超过 ${maxPages} 页，拒绝继续构建`)
    },
    async listContentPaths() {
      // 实验性 API 模式的路由来源是公开端 sitemap；sitemap 已排除 noindex 内容，
      // 因此 noindex 页面/文章不会进入 SSG listRoutes。完整构建应使用 content.json 快照。
      return loadSitemapPaths()
    },
    async listIndexableContentPaths() {
      // 公开端 sitemap 已按后端规则排除 noindex 内容，可索引集合与它一致。
      return loadSitemapPaths()
    },
    async getSitemap(): Promise<SitemapDocument> {
      const sitemap = await loadSitemap()
      return Object.freeze({
        siteUrl: sitemap.site_url,
        entries: Object.freeze(
          sitemap.entries.map((entry) =>
            Object.freeze({
              loc: entry.loc,
              lastmod: entry.lastmod,
              changefreq: entry.changefreq,
              priority: entry.priority,
            }),
          ),
        ),
      })
    },
    async listRedirects() {
      const payload = await requestJson<PublicRedirectListPayload>(
        request,
        baseUrl,
        '/public/v1/redirects',
      )
      // 与快照输入共用同一套校验：重复来源、链式跳转与循环在构建期直接拒绝。
      return Object.freeze(parseRedirects(payload))
    },
  }
}

async function requestJson<T>(request: ApiFetch, baseUrl: string, path: string): Promise<T> {
  const response = await request(`${baseUrl}${path}`)
  if (!response.ok) {
    throw new Error(`公开 API 请求失败：GET ${path} 返回 ${response.status}`)
  }
  return (await response.json()) as T
}

/** 详情接口的 404 代表该内容未发布或不存在；其他状态仍视为构建故障。 */
async function requestOptional<T>(request: ApiFetch, baseUrl: string, path: string): Promise<T | undefined> {
  const response = await request(`${baseUrl}${path}`)
  if (response.status === 404) return undefined
  if (!response.ok) {
    throw new Error(`公开 API 请求失败：GET ${path} 返回 ${response.status}`)
  }
  return (await response.json()) as T
}

function mapSite(payload: PublicSitePayload): SiteConfig {
  return Object.freeze({
    id: payload.id,
    name: payload.name,
    domain: payload.domain,
    locale: payload.locale,
    navigation: Object.freeze(payload.navigation.items.map((item) => ({ ...item }))),
    seoDefaults: Object.freeze({ ...payload.seo_defaults }),
    organization: Object.freeze({ ...payload.organization }),
    updatedAt: payload.updated_at,
  })
}

function mapChannel(payload: PublicChannelPayload): ChannelView {
  return Object.freeze({
    id: payload.id,
    name: payload.name,
    slug: payload.slug,
    path: payload.path,
    description: payload.description ?? undefined,
    children: Object.freeze(payload.children.map(mapChannel)),
  })
}

function mapPage(payload: PublicPagePayload): SitePageRecord {
  return Object.freeze({
    kind: 'page',
    title: payload.title,
    slug: payload.slug,
    path: payload.path,
    blocks: Object.freeze(payload.blocks.map(mapBlock)),
    seo: mapSeo(payload.seo),
    publishedAt: payload.published_at,
    updatedAt: payload.updated_at,
  })
}

function mapArticleSummary(
  payload: ApiComponents['schemas']['PublicArticleSummary'],
): SiteArticleRecord {
  return Object.freeze({
    kind: 'article',
    title: payload.title,
    slug: payload.slug,
    path: payload.path,
    summary: payload.summary,
    bodyHtml: '',
    seo: Object.freeze({ noindex: false }),
    tags: Object.freeze(payload.tags.map((tag) => ({ ...tag }))),
    publishedAt: payload.published_at,
    updatedAt: payload.published_at,
    coverUrl: payload.cover_url ?? undefined,
  })
}

function mapArticle(payload: PublicArticlePayload): SiteArticleRecord {
  return Object.freeze({
    kind: 'article',
    title: payload.title,
    slug: payload.slug,
    path: payload.path,
    summary: payload.summary,
    bodyHtml: payload.body_html,
    seo: mapSeo(payload.seo),
    tags: Object.freeze(payload.tags.map((tag) => ({ ...tag }))),
    publishedAt: payload.published_at,
    updatedAt: payload.updated_at,
    coverUrl: payload.cover_url ?? undefined,
    authorName: payload.author_name,
  })
}

function mapSeo(seo: ApiComponents['schemas']['SeoMeta']): SeoMeta {
  return Object.freeze({
    title: seo.title ?? null,
    description: seo.description ?? null,
    canonical_url: seo.canonical_url ?? null,
    og_title: seo.og_title ?? null,
    og_description: seo.og_description ?? null,
    og_image_url: seo.og_image_url ?? null,
    noindex: seo.noindex === true,
  })
}

function mapBlock(block: ApiComponents['schemas']['Block']): BlockNode {
  return {
    id: block.id,
    type: block.type,
    schema_version: block.schema_version,
    config: block.config,
    slots: block.slots,
  }
}

/** 分页元数据来自外部响应，异常时返回 undefined 让调用方以“未满页”判断终止。 */
function readTotalPages(payload: PublicArticleListPayload): number | undefined {
  const totalPages = payload.pagination?.total_pages
  return typeof totalPages === 'number' && Number.isInteger(totalPages) && totalPages > 0
    ? totalPages
    : undefined
}

function slugFromPath(path: string): string | undefined {
  const segments = path.split('/').filter((segment) => segment.length > 0)
  return segments.at(-1)
}

function safePathname(loc: string): string | undefined {
  try {
    const url = new URL(loc)
    return url.pathname === '/' ? '/' : url.pathname.replace(/\/$/, '')
  } catch {
    return undefined
  }
}

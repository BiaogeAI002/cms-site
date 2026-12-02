import type { ApiComponents } from '@cms/api-client'
import type { BlockNode } from '@cms/blocks'
import type { ArticleQuery, SiteRepository } from './repository'
import type {
  ChannelView,
  RedirectRecord,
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
}

const defaultFetch: ApiFetch = async (url) => fetch(url, { headers: { accept: 'application/json' } })

/**
 * 公开端 API 仓储：`/public/v1/*` 就绪后通过 `CMS_PUBLIC_API_BASE_URL` 启用。
 * 端点只返回 active 发布快照，草稿与预览内容不会出现在这里。
 */
export async function createPublicApiSiteRepository(
  options: PublicApiRepositoryOptions,
): Promise<SiteRepository> {
  const baseUrl = options.apiBaseUrl.replace(/\/+$/, '')
  const request = options.fetchImpl ?? defaultFetch
  const sitePayload = await requestJson<PublicSitePayload>(request, baseUrl, '/public/v1/site')
  const site = mapSite(sitePayload)
  let channelsPromise: Promise<readonly ChannelView[]> | undefined
  let sitemapPromise: Promise<PublicSitemapPayload> | undefined

  const loadChannels = async (): Promise<readonly ChannelView[]> => {
    channelsPromise ??= requestJson<PublicChannelPayload[]>(request, baseUrl, '/public/v1/channels').then(
      (payload) => Object.freeze(payload.map(mapChannel)),
    )
    return channelsPromise
  }

  const loadSitemap = async (): Promise<PublicSitemapPayload> => {
    sitemapPromise ??= requestJson<PublicSitemapPayload>(request, baseUrl, '/public/v1/sitemap')
    return sitemapPromise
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
      const params = new URLSearchParams()
      if (query.channelId) {
        const channel = (await loadChannels()).find((item) => item.id === query.channelId)
        if (!channel) return []
        params.set('channel', channel.slug)
      }
      const limit = Math.min(Math.max(query.limit ?? 100, 1), 100)
      params.set('page', '1')
      params.set('page_size', String(limit))
      const payload = await requestJson<PublicArticleListPayload>(
        request,
        baseUrl,
        `/public/v1/articles?${params.toString()}`,
      )
      return Object.freeze(payload.items.map((item) => mapArticleSummary(item)))
    },
    async listContentPaths() {
      const sitemap = await loadSitemap()
      const paths = new Set<string>()
      for (const entry of sitemap.entries) {
        const path = safePathname(entry.loc)
        if (path) paths.add(path)
      }
      return Object.freeze([...paths].sort())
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
      return Object.freeze(
        payload.items.map(
          (item): RedirectRecord =>
            Object.freeze({
              fromPath: item.from_path,
              toPath: item.to_path,
              statusCode: 301 as const,
            }),
        ),
      )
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

import type { SeoMeta, SiteConfig } from '../data/types'

export type RobotsDirective = 'index,follow' | 'noindex,follow' | 'noindex,nofollow'
export type OgType = 'website' | 'article'

export interface SeoInput {
  readonly site: SiteConfig
  readonly path: string
  /** 内容标题；首页可取站点名，文章/页面取快照标题。 */
  readonly contentTitle: string
  readonly seo?: SeoMeta
  /** 文章摘要；meta description 的第二优先级。 */
  readonly summary?: string
  readonly coverUrl?: string
  readonly notFound?: boolean
  /** 页面类型决定 OG type：文章页 article，其余 website。 */
  readonly ogType?: OgType
}

export interface ResolvedSeo {
  readonly title: string
  readonly description: string
  /** 404 不输出 canonical，避免把不存在的路径登记为规范地址。 */
  readonly canonicalUrl?: string
  readonly ogTitle: string
  readonly ogDescription: string
  readonly ogImageUrl?: string
  readonly ogType: OgType
  readonly siteName: string
  readonly locale: string
  readonly robots: RobotsDirective
  /** 404 页不输出 canonical 与 OG/Twitter，仅保留 title/description/robots。 */
  readonly notFound: boolean
}

const TITLE_MAX_LENGTH = 70
const DESCRIPTION_MAX_LENGTH = 300
const ABSOLUTE_HTTP_URL = /^https?:\/\/[^\s]+$/i
const WORD_BOUNDARY_MIN_RATIO = 0.6

export class SeoConfigError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SeoConfigError'
  }
}

/**
 * 站点 base URL 只从部署配置或站点 domain 推导，禁止使用 localhost：
 * canonical、OG、sitemap 的绝对地址都基于它生成。
 */
export function resolveBaseUrl(site: SiteConfig): string {
  const override = readBuildInjectedBaseUrl()
  const candidate = override ?? `https://${site.domain}`
  if (!ABSOLUTE_HTTP_URL.test(candidate)) {
    throw new SeoConfigError(`站点 base URL 非法：${candidate}`)
  }
  return candidate.replace(/\/+$/, '')
}

function readBuildInjectedBaseUrl(): string | undefined {
  if (typeof __CMS_SITE_BASE_URL__ !== 'string') return undefined
  const trimmed = __CMS_SITE_BASE_URL__.trim()
  return trimmed.length > 0 ? trimmed : undefined
}

/** 按 spec 8.1 解析 title/description/canonical/OG/robots 的回退链。 */
export function resolveSeo(input: SeoInput): ResolvedSeo {
  const baseUrl = resolveBaseUrl(input.site)
  const seo = input.seo
  const suffix = input.site.seoDefaults.title_suffix ?? ''
  const contentTitle = input.contentTitle.trim() || input.site.name

  const rawTitle = (seo?.title?.trim() || `${contentTitle}${suffix}`).trim()
  const title = truncateAtWordBoundary(rawTitle, TITLE_MAX_LENGTH)
  const rawDescription = (
    seo?.description?.trim() ||
    input.summary?.trim() ||
    input.site.seoDefaults.default_description?.trim() ||
    ''
  )
  const description = truncateAtWordBoundary(rawDescription, DESCRIPTION_MAX_LENGTH)
  const canonicalUrl = input.notFound ? undefined : resolveCanonicalUrl(seo?.canonical_url, baseUrl, input.path)
  const ogImageUrl =
    resolveAbsoluteUrl(seo?.og_image_url, baseUrl) ??
    resolveAbsoluteUrl(input.coverUrl, baseUrl) ??
    resolveAbsoluteUrl(input.site.seoDefaults.default_og_image_url, baseUrl)

  const resolved: {
    title: string
    description: string
    canonicalUrl?: string
    ogTitle: string
    ogDescription: string
    ogImageUrl?: string
    ogType: OgType
    siteName: string
    locale: string
    robots: RobotsDirective
    notFound: boolean
  } = {
    title,
    description,
    ogTitle: truncateAtWordBoundary(seo?.og_title?.trim() || title, TITLE_MAX_LENGTH),
    ogDescription: truncateAtWordBoundary(
      seo?.og_description?.trim() || description,
      DESCRIPTION_MAX_LENGTH,
    ),
    ogType: input.ogType ?? 'website',
    siteName: input.site.name,
    locale: input.site.locale.replace('-', '_'),
    robots: input.notFound ? 'noindex,nofollow' : seo?.noindex ? 'noindex,follow' : 'index,follow',
    notFound: input.notFound === true,
  }
  if (canonicalUrl) resolved.canonicalUrl = canonicalUrl
  if (ogImageUrl) resolved.ogImageUrl = ogImageUrl

  return Object.freeze(resolved)
}

/** 按词边界截断；中文没有空格时按字符截断，保证阈值明确。 */
export function truncateAtWordBoundary(text: string, maxLength: number): string {
  if (text.length <= maxLength) return text

  const candidate = text.slice(0, maxLength)
  const lastSpace = candidate.lastIndexOf(' ')
  // 空格太靠前时截断会丢掉大段内容，此时直接按字符截断。
  const cut = lastSpace > maxLength * WORD_BOUNDARY_MIN_RATIO ? candidate.slice(0, lastSpace) : candidate
  return cut.trimEnd()
}

/**
 * canonical 始终是不带查询串与哈希的绝对地址：显式值先校验，再剥离 search/hash；
 * 非法值回退到 base URL + path。
 */
function resolveCanonicalUrl(
  value: string | null | undefined,
  baseUrl: string,
  path: string,
): string {
  const explicit = resolveAbsoluteUrl(value, baseUrl)
  if (!explicit) return joinSiteUrl(baseUrl, path)

  const url = new URL(explicit)
  return `${url.origin}${url.pathname}`
}

/** 只接受 http(s) 绝对地址；站内相对路径按站点 base URL 补全。 */
export function resolveAbsoluteUrl(value: string | null | undefined, baseUrl: string): string | undefined {
  const trimmed = value?.trim()
  if (!trimmed) return undefined
  if (ABSOLUTE_HTTP_URL.test(trimmed)) return trimmed
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) return joinSiteUrl(baseUrl, trimmed)
  return undefined
}

function joinSiteUrl(baseUrl: string, path: string): string {
  return path === '/' ? `${baseUrl}/` : `${baseUrl}${path}`
}

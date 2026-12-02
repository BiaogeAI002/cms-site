import type { SiteRepository } from '../data/repository'
import type { SitemapEntryRecord } from '../data/types'
import { resolveBaseUrl } from '../seo/metadata'

/** spec 8.3 的站点默认值：首页 weekly/1.0，其他页面 monthly/0.8，文章 weekly/0.7。 */
const SITEMAP_DEFAULTS = Object.freeze({
  home: { changefreq: 'weekly', priority: 1.0 },
  page: { changefreq: 'monthly', priority: 0.8 },
  article: { changefreq: 'weekly', priority: 0.7 },
} as const)

export class SitemapValidationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SitemapValidationError'
  }
}

/**
 * 优先使用公开端/M3 提供的 sitemap 快照；没有时按已发布页面与文章推导。
 * 提供的条目必须与本次构建的页面/文章路由一一对应，且使用配置的 base URL：
 * 多一条会索引不存在的内容，少一条会让已发布页面漏出 sitemap，构建期直接失败。
 */
export async function buildSitemapEntries(
  repository: SiteRepository,
): Promise<readonly SitemapEntryRecord[]> {
  const baseUrl = resolveBaseUrl(repository.site)
  const provided = await repository.getSitemap()
  if (provided && provided.entries.length > 0) {
    const [contentPaths, indexablePaths] = await Promise.all([
      repository.listContentPaths(),
      repository.listIndexableContentPaths(),
    ])
    return validateProvidedSitemap(provided.entries, baseUrl, contentPaths, indexablePaths)
  }

  const [pages, articles] = await Promise.all([
    repository.listPages(),
    repository.listArticles(),
  ])
  // 与后端 sitemap 规则一致：noindex 内容即使已发布也不进入 sitemap。
  const indexablePages = pages.filter((page) => page.seo.noindex !== true)
  const indexableArticles = articles.filter((article) => article.seo.noindex !== true)
  const entries: SitemapEntryRecord[] = [
    ...indexablePages.map((page) =>
      Object.freeze({
        loc: absoluteLoc(baseUrl, page.path),
        lastmod: page.updatedAt,
        changefreq: page.path === '/' ? SITEMAP_DEFAULTS.home.changefreq : SITEMAP_DEFAULTS.page.changefreq,
        priority: page.path === '/' ? SITEMAP_DEFAULTS.home.priority : SITEMAP_DEFAULTS.page.priority,
      }),
    ),
    ...indexableArticles.map((article) =>
      Object.freeze({
        loc: absoluteLoc(baseUrl, article.path),
        lastmod: article.updatedAt,
        changefreq: SITEMAP_DEFAULTS.article.changefreq,
        priority: SITEMAP_DEFAULTS.article.priority,
      }),
    ),
  ]

  entries.sort((left, right) => left.loc.localeCompare(right.loc))
  return entries
}

function validateProvidedSitemap(
  entries: readonly SitemapEntryRecord[],
  baseUrl: string,
  contentPaths: readonly string[],
  indexablePaths: readonly string[],
): readonly SitemapEntryRecord[] {
  const expectedOrigin = new URL(baseUrl).origin
  const expectedPaths = new Set(contentPaths)
  const requiredPaths = new Set(indexablePaths)
  const noindexPaths = new Set(contentPaths.filter((path) => !requiredPaths.has(path)))
  const seenPaths = new Set<string>()

  for (const entry of entries) {
    let url: URL
    try {
      url = new URL(entry.loc)
    } catch {
      throw new SitemapValidationError(`sitemap 条目不是合法绝对地址：${entry.loc}`)
    }
    if (url.origin !== expectedOrigin) {
      throw new SitemapValidationError(
        `sitemap 条目 ${entry.loc} 与站点 base URL ${baseUrl} 不同源，不能混用域名`,
      )
    }

    const path = url.pathname === '/' ? '/' : url.pathname.replace(/\/+$/, '')
    if (!expectedPaths.has(path)) {
      throw new SitemapValidationError(`sitemap 条目 ${entry.loc} 不在本次构建的内容路由中`)
    }
    if (noindexPaths.has(path)) {
      throw new SitemapValidationError(`sitemap 条目 ${entry.loc} 属于 noindex 内容，不应进入 sitemap`)
    }
    if (seenPaths.has(path)) {
      throw new SitemapValidationError(`sitemap 条目 ${entry.loc} 重复登记`)
    }
    seenPaths.add(path)
  }

  // 只要求可索引内容有 entry；published + noindex 的内容允许被后端 sitemap 排除。
  for (const path of requiredPaths) {
    if (!seenPaths.has(path)) {
      throw new SitemapValidationError(`可索引内容路由 ${path} 缺少 sitemap 条目`)
    }
  }

  return [...entries].sort((left, right) => left.loc.localeCompare(right.loc))
}

export async function renderSitemap(repository: SiteRepository): Promise<string> {
  const entries = await buildSitemapEntries(repository)
  const urls = entries.map(
    (entry) =>
      `<url><loc>${escapeXml(entry.loc)}</loc><lastmod>${escapeXml(entry.lastmod)}</lastmod>` +
      `<changefreq>${escapeXml(entry.changefreq)}</changefreq><priority>${formatPriority(entry.priority)}</priority></url>`,
  )

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...urls,
    '</urlset>',
    '',
  ].join('\n')
}

/** 保留两位小数并去掉多余零；整数补一位小数，与 spec 中的 1.0/0.8/0.7 写法一致。 */
function formatPriority(value: number): string {
  const rounded = Math.round(value * 100) / 100
  return Number.isInteger(rounded) ? rounded.toFixed(1) : String(rounded)
}

function absoluteLoc(baseUrl: string, path: string): string {
  return path === '/' ? `${baseUrl}/` : `${baseUrl}${path}`
}

function escapeXml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;')
}

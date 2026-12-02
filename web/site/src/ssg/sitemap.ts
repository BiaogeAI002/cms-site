import type { SiteRepository } from '../data/repository'
import type { SitemapEntryRecord } from '../data/types'
import { resolveBaseUrl } from '../seo/metadata'

/** spec 8.3 的站点默认值：首页 weekly/1.0，其他页面 monthly/0.8，文章 weekly/0.7。 */
const SITEMAP_DEFAULTS = Object.freeze({
  home: { changefreq: 'weekly', priority: 1.0 },
  page: { changefreq: 'monthly', priority: 0.8 },
  article: { changefreq: 'weekly', priority: 0.7 },
} as const)

/**
 * 优先使用公开端/M3 提供的 sitemap 快照；没有时按已发布页面与文章推导。
 * 两种来源都只包含发布快照内容，草稿与下线内容不会进入构建产物。
 */
export async function buildSitemapEntries(
  repository: SiteRepository,
): Promise<readonly SitemapEntryRecord[]> {
  const baseUrl = resolveBaseUrl(repository.site)
  const provided = await repository.getSitemap()
  if (provided && provided.entries.length > 0) {
    return provided.entries
  }

  const [pages, articles] = await Promise.all([
    repository.listPages(),
    repository.listArticles(),
  ])
  const entries: SitemapEntryRecord[] = [
    ...pages.map((page) =>
      Object.freeze({
        loc: absoluteLoc(baseUrl, page.path),
        lastmod: page.updatedAt,
        changefreq: page.path === '/' ? SITEMAP_DEFAULTS.home.changefreq : SITEMAP_DEFAULTS.page.changefreq,
        priority: page.path === '/' ? SITEMAP_DEFAULTS.home.priority : SITEMAP_DEFAULTS.page.priority,
      }),
    ),
    ...articles.map((article) =>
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

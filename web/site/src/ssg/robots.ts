import type { SiteRepository } from '../data/repository'
import { resolveBaseUrl } from '../seo/metadata'

/**
 * robots.txt 固定包含 sitemap 绝对地址，并屏蔽管理端、公开 API 与预览路径（spec 8.3）。
 * 预览页与草稿不进入发布快照，因此这里不需要逐条声明。
 */
export function renderRobots(repository: SiteRepository): string {
  const baseUrl = resolveBaseUrl(repository.site)
  return [
    'User-agent: *',
    'Disallow: /api/',
    'Disallow: /preview/',
    'Disallow: /admin/',
    `Sitemap: ${baseUrl}/sitemap.xml`,
    '',
  ].join('\n')
}

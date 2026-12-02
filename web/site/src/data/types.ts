import type { ApiComponents } from '@cms/api-client'
import type { BlockNode } from '@cms/blocks'

/** 公开端契约类型直接取 @cms/api-client 生成结果，避免手写 SEO/站点字段与契约漂移。 */
export type SeoMeta = ApiComponents['schemas']['SeoMeta']
export type Organization = ApiComponents['schemas']['OrganizationJsonLd']
export type SeoDefaults = ApiComponents['schemas']['SeoDefaults']
export type NavItem = ApiComponents['schemas']['NavItem']
export type TagRef = ApiComponents['schemas']['TagRef']

/** 站点配置在构建期归一化后的形态；导航已统一为链接数组。 */
export interface SiteConfig {
  readonly id: string
  readonly name: string
  readonly domain: string
  readonly locale: string
  readonly navigation: readonly NavItem[]
  readonly seoDefaults: SeoDefaults
  readonly organization: Organization
  readonly updatedAt?: string
}

/** 频道页展示数据；children 保留两级树用于生成子频道路由。 */
export interface ChannelView {
  readonly id: string
  readonly name: string
  readonly slug: string
  readonly path: string
  readonly description?: string
  readonly children: readonly ChannelView[]
}

/** 单页（含首页）的发布快照；blocks 在渲染时交由区块注册表降级处理。 */
export interface SitePageRecord {
  readonly kind: 'page'
  readonly title: string
  readonly slug: string
  readonly path: string
  readonly blocks: readonly BlockNode[]
  readonly seo: SeoMeta
  readonly publishedAt: string
  readonly updatedAt: string
}

/** 文章发布快照；bodyHtml 为服务端按白名单清洗后的正文。 */
export interface SiteArticleRecord {
  readonly kind: 'article'
  readonly title: string
  readonly slug: string
  readonly path: string
  readonly summary: string
  readonly bodyHtml: string
  readonly seo: SeoMeta
  readonly tags: readonly TagRef[]
  readonly publishedAt: string
  readonly updatedAt: string
  /** 所属频道 id，用于频道页列表过滤；公开端文章摘要不直接暴露该字段。 */
  readonly channelId?: string
  readonly coverUrl?: string
  readonly authorName?: string
}

export interface RedirectRecord {
  readonly fromPath: string
  readonly toPath: string
  readonly statusCode: 301
}

export type ChangeFreq = 'daily' | 'weekly' | 'monthly' | 'yearly'

export interface SitemapEntryRecord {
  readonly loc: string
  readonly lastmod: string
  readonly changefreq: ChangeFreq
  readonly priority: number
}

/** 公开端 sitemap 响应：有值时直接作为构建产物，避免重复推导。 */
export interface SitemapDocument {
  readonly siteUrl: string
  readonly entries: readonly SitemapEntryRecord[]
}

/** 构建期输入的发布快照包，结构对齐 M3 `release_items.snapshot` 与站点快照。 */
export interface SiteSnapshotBundle {
  readonly releaseId?: string
  readonly site: SiteConfig
  readonly channels: readonly ChannelView[]
  readonly pages: readonly SitePageRecord[]
  readonly articles: readonly SiteArticleRecord[]
  readonly redirects: readonly RedirectRecord[]
  readonly sitemap?: SitemapDocument
}

/** 页面渲染层的文章摘要，对应列表区块 `{items:[{title,description,href}]}` 的数据源。 */
export interface ArticleSummaryView {
  readonly title: string
  readonly path: string
  readonly summary: string
  readonly publishedAt: string
  readonly tags: readonly TagRef[]
}

export interface ArticleViewData extends ArticleSummaryView {
  readonly bodyHtml: string
  readonly updatedAt: string
  readonly coverUrl?: string
  readonly authorName?: string
}

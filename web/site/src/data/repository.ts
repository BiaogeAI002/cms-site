import type {
  ChannelView,
  RedirectRecord,
  SiteArticleRecord,
  SiteConfig,
  SitePageRecord,
  SitemapDocument,
} from './types'

export interface ArticleQuery {
  readonly channelId?: string
  /** 列表区块声明的条数上限；未提供时取全部。 */
  readonly limit?: number
}

/**
 * 公开发布数据的仓储边界。
 *
 * SSG 构建期用发布快照实现；公开 API 就绪后换成 HTTP 实现，页面层与区块取数层
 * 不感知数据来源。所有方法只返回已发布内容，草稿隔离由实现方保证。
 */
export interface SiteRepository {
  readonly site: SiteConfig
  /** 全部频道（含子频道），用于生成频道页路由。 */
  listChannels(): Promise<readonly ChannelView[]>
  findChannelByPath(path: string): Promise<ChannelView | undefined>
  findPageByPath(path: string): Promise<SitePageRecord | undefined>
  findArticleByPath(path: string): Promise<SiteArticleRecord | undefined>
  listPages(): Promise<readonly SitePageRecord[]>
  listArticles(query?: ArticleQuery): Promise<readonly SiteArticleRecord[]>
  /** 页面与文章的站点内路径，用于 SSG 枚举内容路由（含 noindex 页面）。 */
  listContentPaths(): Promise<readonly string[]>
  /**
   * 可进入 sitemap 的内容路径：已发布且 `seo.noindex !== true`。
   * 后端 sitemap 会排除 noindex 内容，交叉校验时不能用全量内容路径要求逐条有 entry。
   */
  listIndexableContentPaths(): Promise<readonly string[]>
  /** 公开端已有的 sitemap 数据；构建期优先使用，缺失时按 spec 8.3 推导。 */
  getSitemap(): Promise<SitemapDocument | undefined>
  listRedirects(): Promise<readonly RedirectRecord[]>
}

import { flattenChannels } from './channels'
import type { ArticleQuery, SiteRepository } from './repository'
import type { SiteArticleRecord, SiteSnapshotBundle, SitemapDocument } from './types'

/** 发布快照仓储：构建期唯一的数据来源，输入只含已发布快照。 */
export function createSnapshotSiteRepository(bundle: SiteSnapshotBundle): SiteRepository {
  const channels = Object.freeze(flattenChannels(bundle.channels))
  const channelsByPath = new Map(channels.map((channel) => [channel.path, channel]))
  const pagesByPath = new Map(bundle.pages.map((page) => [page.path, page]))
  const articlesByPath = new Map(bundle.articles.map((article) => [article.path, article]))
  const orderedArticles = Object.freeze(sortArticles(bundle.articles))
  const contentPaths = Object.freeze(
    [...bundle.pages.map((page) => page.path), ...bundle.articles.map((article) => article.path)].sort(),
  )
  const indexableContentPaths = Object.freeze(
    [
      ...bundle.pages.filter((page) => page.seo.noindex !== true).map((page) => page.path),
      ...bundle.articles.filter((article) => article.seo.noindex !== true).map((article) => article.path),
    ].sort(),
  )
  const redirects = Object.freeze([...bundle.redirects].sort((left, right) => left.fromPath.localeCompare(right.fromPath)))
  const sitemap: SitemapDocument | undefined = bundle.sitemap

  return {
    site: bundle.site,
    async listChannels() {
      return channels
    },
    async findChannelByPath(path: string) {
      return channelsByPath.get(path)
    },
    async findPageByPath(path: string) {
      return pagesByPath.get(path)
    },
    async findArticleByPath(path: string) {
      return articlesByPath.get(path)
    },
    async listPages() {
      return bundle.pages
    },
    async listArticles(query: ArticleQuery = {}) {
      const filtered = query.channelId
        ? orderedArticles.filter((article) => article.channelId === query.channelId)
        : orderedArticles
      return query.limit !== undefined ? filtered.slice(0, Math.max(0, query.limit)) : filtered
    },
    async listContentPaths() {
      return contentPaths
    },
    async listIndexableContentPaths() {
      return indexableContentPaths
    },
    async getSitemap() {
      return sitemap
    },
    async listRedirects() {
      return redirects
    },
  }
}

/** 发布时间倒序；同一批次同秒时按路径排序，保证 SSG 产物稳定可复现。 */
export function sortArticles(articles: readonly SiteArticleRecord[]): SiteArticleRecord[] {
  return [...articles].sort((left, right) => {
    if (left.publishedAt !== right.publishedAt) {
      return right.publishedAt.localeCompare(left.publishedAt)
    }
    return left.path.localeCompare(right.path)
  })
}

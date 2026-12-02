import {
  defaultBlockDefinitions,
  resolvePageBlockData,
  type BlockDataMap,
  type BlockNode,
} from '@cms/blocks'
import type { SiteRepository } from '../data/repository'
import { createSiteBlockDataResolver } from '../data/resolver'
import type {
  ArticleSummaryView,
  ArticleViewData,
  ChannelView,
  SiteArticleRecord,
  SitePageRecord,
} from '../data/types'
import { articleJsonLd, organizationJsonLd, type JsonLdNode } from '../seo/json-ld'
import { resolveBaseUrl, resolveSeo, type ResolvedSeo } from '../seo/metadata'
import { normalizeRoutePath } from '../site-routing'

export type PageKind = 'home' | 'page' | 'channel' | 'article' | 'not-found'

/** 传给 App 的整页渲染数据；同样作为 hydration 的 page-data.json 内容。 */
export interface PageRenderData {
  readonly kind: PageKind
  readonly path: string
  readonly title: string
  readonly blocks: readonly BlockNode[]
  readonly data: BlockDataMap
  readonly article?: ArticleViewData
  readonly channel?: ChannelView
  readonly articles?: readonly ArticleSummaryView[]
}

export interface BuiltPage {
  readonly page: PageRenderData
  readonly seo: ResolvedSeo
  readonly jsonLd: readonly JsonLdNode[]
}

/**
 * 路由解析顺序：频道 → 单页 → 文章 → 404。
 * 发布快照保证三类路径不冲突；未知或非法路径统一渲染 404，不抛错中断构建。
 */
export async function buildPage(repository: SiteRepository, rawPath: string): Promise<BuiltPage> {
  const path = normalizeRoutePath(rawPath)
  if (!path) return buildNotFoundPage(repository, rawPath)

  const channel = await repository.findChannelByPath(path)
  if (channel) return buildChannelPage(repository, path, channel)

  const page = await repository.findPageByPath(path)
  if (page) return buildContentPage(repository, path, page)

  const article = await repository.findArticleByPath(path)
  if (article) return buildArticlePage(repository, path, article)

  return buildNotFoundPage(repository, path)
}

async function buildChannelPage(
  repository: SiteRepository,
  path: string,
  channel: ChannelView,
): Promise<BuiltPage> {
  const articles = await repository.listArticles({ channelId: channel.id })
  const seo = resolveSeo({
    site: repository.site,
    path,
    contentTitle: channel.name,
    summary: channel.description,
    ogType: 'website',
  })

  return {
    page: Object.freeze({
      kind: 'channel',
      path,
      title: channel.name,
      blocks: Object.freeze([]),
      data: Object.freeze({}),
      channel,
      articles: Object.freeze(articles.map(toArticleSummary)),
    }),
    seo,
    jsonLd: Object.freeze([organizationJsonLd(repository.site)]),
  }
}

async function buildContentPage(
  repository: SiteRepository,
  path: string,
  page: SitePageRecord,
): Promise<BuiltPage> {
  // 页面层统一批量解析区块取数，区块自身不发起请求（沿用 M2 BlockDataResolver）。
  const data = await resolvePageBlockData(
    page.blocks,
    defaultBlockDefinitions,
    createSiteBlockDataResolver(repository),
  )
  const seo = resolveSeo({
    site: repository.site,
    path,
    contentTitle: page.title,
    seo: page.seo,
    ogType: 'website',
  })

  return {
    page: Object.freeze({
      kind: path === '/' ? 'home' : 'page',
      path,
      title: page.title,
      blocks: page.blocks,
      data,
    }),
    seo,
    jsonLd: Object.freeze([organizationJsonLd(repository.site)]),
  }
}

async function buildArticlePage(
  repository: SiteRepository,
  path: string,
  article: SiteArticleRecord,
): Promise<BuiltPage> {
  const view = toArticleView(article)
  const seo = resolveSeo({
    site: repository.site,
    path,
    contentTitle: article.title,
    seo: article.seo,
    summary: article.summary,
    coverUrl: article.coverUrl,
    ogType: 'article',
  })
  const canonicalUrl = seo.canonicalUrl ?? `${resolveBaseUrl(repository.site)}${path}`
  const jsonLd = articleJsonLd({
    site: repository.site,
    article: view,
    canonicalUrl,
    imageUrl: seo.ogImageUrl,
  })

  return {
    page: Object.freeze({
      kind: 'article',
      path,
      title: article.title,
      blocks: Object.freeze([]),
      data: Object.freeze({}),
      article: view,
    }),
    seo,
    jsonLd: Object.freeze([organizationJsonLd(repository.site), jsonLd]),
  }
}

export function buildNotFoundPage(repository: SiteRepository, rawPath: string): BuiltPage {
  const path = normalizeRoutePath(rawPath) ?? '/'
  const seo = resolveSeo({
    site: repository.site,
    path,
    contentTitle: '页面未找到',
    notFound: true,
  })

  return {
    page: Object.freeze({
      kind: 'not-found',
      path,
      title: '页面未找到',
      blocks: Object.freeze([]),
      data: Object.freeze({}),
    }),
    seo,
    jsonLd: Object.freeze([organizationJsonLd(repository.site)]),
  }
}

function toArticleSummary(article: SiteArticleRecord): ArticleSummaryView {
  return Object.freeze({
    title: article.title,
    path: article.path,
    summary: article.summary,
    publishedAt: article.publishedAt,
    tags: article.tags,
  })
}

function toArticleView(article: SiteArticleRecord): ArticleViewData {
  const view: {
    title: string
    path: string
    summary: string
    publishedAt: string
    tags: typeof article.tags
    bodyHtml: string
    updatedAt: string
    coverUrl?: string
    authorName?: string
  } = {
    title: article.title,
    path: article.path,
    summary: article.summary,
    publishedAt: article.publishedAt,
    tags: article.tags,
    bodyHtml: article.bodyHtml,
    updatedAt: article.updatedAt,
  }
  if (article.coverUrl) view.coverUrl = article.coverUrl
  if (article.authorName) view.authorName = article.authorName
  return Object.freeze(view)
}

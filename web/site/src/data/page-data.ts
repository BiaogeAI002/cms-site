import { isRecord, type BlockNode } from '@cms/blocks'
import type { ArticleSummaryView, ArticleViewData, ChannelView, TagRef } from './types'
import type { PageKind, PageRenderData } from '../pages/page-model'

const PAGE_KINDS = new Set<PageKind>(['home', 'page', 'channel', 'article', 'not-found'])

/**
 * 客户端读取 page-data.json 的边界校验：静态文件可能缺失或被替换，
 * 结构不符时返回 undefined，由调用方降级到 404 而不是渲染半截页面。
 */
export function parsePageData(value: unknown): PageRenderData | undefined {
  if (!isRecord(value)) return undefined

  const kind = value.kind
  if (typeof kind !== 'string' || !PAGE_KINDS.has(kind as PageKind)) return undefined
  if (typeof value.path !== 'string' || typeof value.title !== 'string') return undefined
  if (!Array.isArray(value.blocks)) return undefined
  if (!isRecord(value.data)) return undefined

  const page: {
    kind: PageKind
    path: string
    title: string
    blocks: readonly BlockNode[]
    data: Readonly<Record<string, unknown>>
    article?: ArticleViewData
    channel?: ChannelView
    articles?: readonly ArticleSummaryView[]
  } = {
    kind: kind as PageKind,
    path: value.path,
    title: value.title,
    blocks: value.blocks.filter(isRecord) as BlockNode[],
    data: value.data,
  }

  if (kind === 'article') {
    const article = parseArticle(value.article)
    if (!article) return undefined
    page.article = article
  } else if (kind === 'channel') {
    const channel = parseChannel(value.channel)
    if (!channel) return undefined
    page.channel = channel
    page.articles = Array.isArray(value.articles)
      ? value.articles.flatMap((item) => {
          const summary = parseArticleSummary(item)
          return summary ? [summary] : []
        })
      : []
  }

  return Object.freeze(page)
}

export function createNotFoundPageData(path = '/'): PageRenderData {
  return Object.freeze({
    kind: 'not-found',
    path,
    title: '页面未找到',
    blocks: Object.freeze([]),
    data: Object.freeze({}),
  })
}

function parseArticle(value: unknown): ArticleViewData | undefined {
  const summary = parseArticleSummary(value)
  if (!summary || !isRecord(value)) return undefined
  if (typeof value.bodyHtml !== 'string' || typeof value.updatedAt !== 'string') return undefined

  const article: {
    title: string
    path: string
    summary: string
    publishedAt: string
    tags: readonly TagRef[]
    bodyHtml: string
    updatedAt: string
    coverUrl?: string
    authorName?: string
  } = { ...summary, bodyHtml: value.bodyHtml, updatedAt: value.updatedAt }
  if (typeof value.coverUrl === 'string') article.coverUrl = value.coverUrl
  if (typeof value.authorName === 'string') article.authorName = value.authorName
  return Object.freeze(article)
}

function parseArticleSummary(value: unknown): ArticleSummaryView | undefined {
  if (!isRecord(value)) return undefined
  if (
    typeof value.title !== 'string' ||
    typeof value.path !== 'string' ||
    typeof value.summary !== 'string' ||
    typeof value.publishedAt !== 'string'
  ) {
    return undefined
  }

  return Object.freeze({
    title: value.title,
    path: value.path,
    summary: value.summary,
    publishedAt: value.publishedAt,
    tags: parseTags(value.tags),
  })
}

function parseTags(value: unknown): readonly TagRef[] {
  if (!Array.isArray(value)) return Object.freeze([])
  return Object.freeze(
    value.flatMap((item): TagRef[] => {
      if (!isRecord(item) || typeof item.name !== 'string' || typeof item.slug !== 'string') return []
      return [{ id: typeof item.id === 'string' ? item.id : item.slug, name: item.name, slug: item.slug }]
    }),
  )
}

function parseChannel(value: unknown): ChannelView | undefined {
  if (!isRecord(value)) return undefined
  if (
    typeof value.id !== 'string' ||
    typeof value.name !== 'string' ||
    typeof value.slug !== 'string' ||
    typeof value.path !== 'string'
  ) {
    return undefined
  }

  return Object.freeze({
    id: value.id,
    name: value.name,
    slug: value.slug,
    path: value.path,
    description: typeof value.description === 'string' ? value.description : undefined,
    children: Object.freeze(
      Array.isArray(value.children)
        ? value.children.flatMap((child) => {
            const parsed = parseChannel(child)
            return parsed ? [parsed] : []
          })
        : [],
    ),
  })
}

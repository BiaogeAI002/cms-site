import {
  CONTENT_STATUS_LABELS,
  canSubmitReview,
  isEditableStatus,
  normalizeSeoMeta,
  sanitizeArticleDetail,
  sanitizeArticleHtml,
  toArticleSummary,
  validateArticleWrite,
  type ArticleCreateRequest,
  type ArticleDetail,
  type ArticleList,
  type ArticleSummary,
  type ArticleUpdateRequest,
  type ContentStatus,
  type Tag,
  type TagRef,
} from './article'
import { ConflictError, NotFoundError, ValidationError } from './errors'
import { generateUuid } from './id'
import type { MediaReferenceStore } from './media-references'

/**
 * 文章列表查询参数对齐契约 API-025：
 * channel_id/status/tag_id/q/page/page_size。`site_id` 是 M2 mock 的本地扩展，
 * 契约中站点由会话确定；M4 接入真实 API 时不要发送该参数（见 PR 契约缺口）。
 */
export interface ArticleListQuery {
  readonly channel_id?: string
  readonly status?: ContentStatus
  readonly tag_id?: string
  readonly q?: string
  readonly page?: number
  readonly page_size?: number
  readonly site_id?: string
}

/** 保存/加载/状态流转边界；M2 为 localStorage mock，M4 换 API-025~030。 */
export interface ArticleRepository {
  list(query?: ArticleListQuery): Promise<ArticleList>
  load(id: string): Promise<ArticleDetail | undefined>
  create(input: ArticleCreateRequest): Promise<ArticleDetail>
  update(id: string, input: ArticleUpdateRequest): Promise<ArticleDetail>
  submitReview(id: string, revision: number): Promise<ArticleDetail>
  getIssues?(): readonly string[]
  reset?(): Promise<void>
}

export interface MockArticleRepositoryOptions {
  readonly storageKey?: string
  readonly persist?: boolean
  readonly siteId?: string
  readonly author?: ArticleDetail['author']
  readonly referenceStore?: MediaReferenceStore
  readonly channelPaths?: Readonly<Record<string, string>>
  readonly tags?: readonly Tag[]
  readonly idFactory?: () => string
  readonly now?: () => Date
}

const DEFAULT_STORAGE_KEY = 'cms.m2.mock-articles.v1'
const DEFAULT_SITE_ID = 'site-main'
const DEFAULT_AUTHOR: ArticleDetail['author'] = {
  id: 'user-editor',
  display_name: '内容编辑',
}

function cloneArticle<T extends ArticleDetail>(article: T): T {
  return JSON.parse(JSON.stringify(article)) as T
}

/**
 * 本地 mock 文章仓库：内存 Map + 可选 localStorage。
 *
 * 乐观锁、状态机与 slug 唯一性在这里模拟服务端；视图只通过 ArticleRepository
 * 调用，M4 换成 HTTP 实现时保留相同的 409/422 语义。
 */
export function createMockArticleRepository(
  seed: readonly ArticleDetail[] = [],
  options: MockArticleRepositoryOptions = {},
): ArticleRepository {
  const storageKey = options.storageKey ?? DEFAULT_STORAGE_KEY
  const persist = options.persist ?? true
  const siteId = options.siteId ?? DEFAULT_SITE_ID
  const author = options.author ?? DEFAULT_AUTHOR
  const channelPaths = options.channelPaths ?? {}
  const tagCatalog = new Map((options.tags ?? []).map((tag) => [tag.id, tag]))
  const issues: string[] = []
  const articles = new Map<string, ArticleDetail>()

  function syncReferences(article: ArticleDetail): void {
    if (!options.referenceStore) return
    const labels: Record<string, string> = {}
    if (article.cover_media_id) {
      labels[article.cover_media_id] = `文章《${article.title}》封面`
    }
    options.referenceStore.setSource(`article:${article.id}`, labels)
  }

  function applySeed(): void {
    articles.clear()
    for (const article of seed) {
      const copy = cloneArticle(article)
      articles.set(copy.id, copy)
      syncReferences(copy)
    }
  }

  function restore(): void {
    if (typeof window === 'undefined') return
    try {
      const raw = window.localStorage.getItem(storageKey)
      if (!raw) return
      const parsed: unknown = JSON.parse(raw)
      if (!Array.isArray(parsed)) {
        issues.push('本地 mock 文章缓存格式不正确，已使用种子数据。')
        return
      }
      for (const item of parsed) {
        const article = sanitizeArticleDetail(item)
        if (!article) {
          issues.push('本地 mock 文章缓存中有结构损坏的条目，已忽略该文章。')
          continue
        }
        articles.set(article.id, article)
        syncReferences(article)
      }
    } catch {
      // 隐私模式/存储被禁用或缓存不是合法 JSON 时继续使用种子数据。
      issues.push('本地 mock 文章缓存无法解析，已使用种子数据。')
    }
  }

  function persistArticles(): void {
    if (!persist || typeof window === 'undefined') return
    try {
      window.localStorage.setItem(storageKey, JSON.stringify([...articles.values()]))
    } catch {
      // 存储配额或隐私模式限制不影响当前会话内的编辑。
    }
  }

  function resolveTags(tagIds: readonly string[]): TagRef[] {
    const unique = [...new Set(tagIds)]
    if (unique.length > 30) throw new ValidationError('标签最多 30 个')
    return unique.map((tagId) => {
      const tag = tagCatalog.get(tagId)
      if (!tag) throw new ValidationError(`标签 ${tagId} 不存在`)
      return { id: tag.id, name: tag.name, slug: tag.slug }
    })
  }

  /**
   * M2 只能在文章集合内检查 slug；页面与文章共享站点命名空间由 M4 服务端校验，
   * 编辑器提示里的“与页面共享命名空间”不能理解为 mock 已实现该检查。
   */
  function assertSlugAvailable(slug: string, exceptId?: string): void {
    for (const article of articles.values()) {
      if (article.id !== exceptId && article.slug === slug) {
        throw new ConflictError(`slug “${slug}” 已被文章《${article.title}》占用`)
      }
    }
  }

  function pathFor(channelId: string, slug: string): string {
    if (Object.keys(channelPaths).length > 0 && !(channelId in channelPaths)) {
      throw new ValidationError('所属频道不存在')
    }
    const base = (channelPaths[channelId] ?? '').replace(/\/+$/, '')
    return `${base}/${slug}`
  }

  function sanitizeBody(bodyHtml: string): string {
    const sanitized = sanitizeArticleHtml(bodyHtml)
    if (sanitized.html.trim().length === 0) {
      throw new ValidationError('正文清洗后为空：请移除脚本、样式等不允许的内容')
    }
    return sanitized.html
  }

  function summaryOf(article: ArticleDetail): ArticleSummary {
    return toArticleSummary(article)
  }

  applySeed()
  if (persist) restore()

  return {
    async list(query = {}) {
      const page = query.page ?? 1
      const pageSize = query.page_size ?? 20
      if (!Number.isInteger(page) || page < 1) throw new ValidationError('page 必须是从 1 开始的整数')
      if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > 100) {
        throw new ValidationError('page_size 必须是 1~100 的整数')
      }
      if ((query.q?.length ?? 0) > 200) throw new ValidationError('搜索关键词最多 200 个字符')

      const keyword = query.q?.trim().toLowerCase() ?? ''
      const filtered = [...articles.values()]
        .filter((article) => !query.site_id || article.site_id === query.site_id)
        .filter((article) => !query.channel_id || article.channel_id === query.channel_id)
        .filter((article) => !query.status || article.status === query.status)
        .filter((article) => !keyword || article.title.toLowerCase().includes(keyword))
        .filter((article) => !query.tag_id || article.tags.some((tag) => tag.id === query.tag_id))
        .sort((left, right) => {
          const byUpdated = right.updated_at.localeCompare(left.updated_at)
          return byUpdated !== 0 ? byUpdated : right.id.localeCompare(left.id)
        })

      const total = filtered.length
      const totalPages = total === 0 ? 0 : Math.ceil(total / pageSize)
      const start = (page - 1) * pageSize
      return {
        items: filtered.slice(start, start + pageSize).map(summaryOf),
        pagination: { page, page_size: pageSize, total, total_pages: totalPages },
      }
    },

    async load(id) {
      const article = articles.get(id)
      return article ? cloneArticle(article) : undefined
    },

    async create(input) {
      const tagIds = input.tag_ids ?? []
      const bodyHtml = sanitizeBody(input.body_html)
      const seo = normalizeSeoMeta(input.seo)
      const title = input.title.trim()
      const slug = input.slug.trim()
      // M2 原样保存摘要；空摘要由正文前 160 字生成属于 M4 服务端行为，mock 不模拟。
      const summary = input.summary ?? ''

      validateArticleWrite({
        title,
        slug,
        summary,
        bodyHtml,
        channelId: input.channel_id,
        tagIds,
        seo,
      })
      assertSlugAvailable(slug)

      const nowIso = (options.now?.() ?? new Date()).toISOString()
      const article: ArticleDetail = {
        id: (options.idFactory ?? generateUuid)(),
        site_id: siteId,
        channel_id: input.channel_id,
        title,
        slug,
        path: pathFor(input.channel_id, slug),
        summary,
        status: 'draft',
        cover_media_id: input.cover_media_id ?? null,
        revision: 1,
        author: { ...author },
        tags: resolveTags(tagIds),
        published_at: null,
        updated_at: nowIso,
        body_html: bodyHtml,
        seo,
        created_at: nowIso,
      }

      articles.set(article.id, article)
      syncReferences(article)
      persistArticles()
      return cloneArticle(article)
    },

    async update(id, input) {
      const current = articles.get(id)
      if (!current) throw new NotFoundError(`文章 ${id} 不存在`)
      if (input.revision !== current.revision) {
        throw new ConflictError(
          `修订冲突：服务器当前为修订 ${current.revision}，提交的是修订 ${input.revision}`,
          current.revision,
        )
      }
      if (!isEditableStatus(current.status)) {
        throw new ConflictError(
          `${CONTENT_STATUS_LABELS[current.status]}状态的内容不可编辑，请先撤回或等待审核完成`,
          current.revision,
        )
      }

      const title = (input.title ?? current.title).trim()
      const slug = (input.slug ?? current.slug).trim()
      const summary = input.summary ?? current.summary
      const channelId = input.channel_id ?? current.channel_id
      const tagIds = input.tag_ids ?? current.tags.map((tag) => tag.id)
      const bodyHtml = sanitizeBody(input.body_html ?? current.body_html)
      const seo = normalizeSeoMeta(input.seo ?? current.seo)

      validateArticleWrite({
        title,
        slug,
        summary,
        bodyHtml,
        channelId,
        tagIds,
        seo,
      })
      assertSlugAvailable(slug, id)

      const next: ArticleDetail = {
        ...current,
        channel_id: channelId,
        title,
        slug,
        path: pathFor(channelId, slug),
        summary,
        body_html: bodyHtml,
        cover_media_id:
          input.cover_media_id !== undefined ? input.cover_media_id : current.cover_media_id,
        tags: resolveTags(tagIds),
        seo,
        // 已批准/已发布内容修改后进入新的草稿修订，线上快照保持不变（SM-001）。
        status:
          current.status === 'approved' || current.status === 'published' ? 'draft' : current.status,
        revision: current.revision + 1,
        updated_at: (options.now?.() ?? new Date()).toISOString(),
      }

      articles.set(id, next)
      syncReferences(next)
      persistArticles()
      return cloneArticle(next)
    },

    async submitReview(id, revision) {
      const current = articles.get(id)
      if (!current) throw new NotFoundError(`文章 ${id} 不存在`)
      if (revision !== current.revision) {
        throw new ConflictError(
          `修订冲突：服务器当前为修订 ${current.revision}，提交的是修订 ${revision}`,
          current.revision,
        )
      }
      if (!canSubmitReview(current.status)) {
        throw new ConflictError(
          `${CONTENT_STATUS_LABELS[current.status]}状态不能提交审核`,
          current.revision,
        )
      }

      const next: ArticleDetail = {
        ...current,
        status: 'pending_review',
        revision: current.revision + 1,
        updated_at: (options.now?.() ?? new Date()).toISOString(),
      }
      articles.set(id, next)
      persistArticles()
      return cloneArticle(next)
    },

    getIssues() {
      return [...issues]
    },

    async reset() {
      applySeed()
      issues.length = 0
      persistArticles()
    },
  }
}

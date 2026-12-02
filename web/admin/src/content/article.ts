import type { ApiComponents } from '@cms/api-client'
import { ValidationError } from './errors'

/**
 * 文章/标签/频道的管理端类型直接取 @cms/api-client 从契约生成的类型，
 * 避免手写 DTO 与 contracts/openapi.yaml 漂移。M2 仓库是本地 mock，
 * M4 换真实 API 时视图与表单无需改变结构。
 */
export type ArticleSummary = ApiComponents['schemas']['ArticleSummary']
export type ArticleDetail = ApiComponents['schemas']['ArticleDetail']
export type ArticleList = ApiComponents['schemas']['ArticleList']
export type ArticleCreateRequest = ApiComponents['schemas']['ArticleCreateRequest']
export type ArticleUpdateRequest = ApiComponents['schemas']['ArticleUpdateRequest']
export type ContentStatus = ApiComponents['schemas']['ContentStatus']
export type SeoMeta = ApiComponents['schemas']['SeoMeta']
export type TagRef = ApiComponents['schemas']['TagRef']
export type Tag = ApiComponents['schemas']['Tag']
export type Channel = ApiComponents['schemas']['Channel']

export const CONTENT_STATUSES: readonly ContentStatus[] = [
  'draft',
  'pending_review',
  'approved',
  'published',
  'offline',
]

export const CONTENT_STATUS_LABELS: Record<ContentStatus, string> = {
  draft: '草稿',
  pending_review: '待审',
  approved: '已批准',
  published: '已发布',
  offline: '已下线',
}

/** 待审内容被锁定；已发布/已批准内容再编辑会回到草稿（SM-001）。 */
export function isEditableStatus(status: ContentStatus): boolean {
  return status === 'draft' || status === 'approved' || status === 'published'
}

export function canSubmitReview(status: ContentStatus): boolean {
  return status === 'draft' || status === 'offline'
}

/**
 * 富文本以结构化片段编辑，不提供任意 HTML/JS 输入。
 * 保存时序列化为契约的 body_html；服务端仍会按白名单再次清洗（spec 9.3）。
 */
export type RichTextHeadingLevel = 2 | 3 | 4

export type RichTextFragment =
  | { readonly kind: 'paragraph'; readonly text: string }
  | { readonly kind: 'heading'; readonly level: RichTextHeadingLevel; readonly text: string }
  | { readonly kind: 'list_item'; readonly text: string }
  | { readonly kind: 'quote'; readonly text: string }

export const RICH_TEXT_FRAGMENT_LABELS: Record<RichTextFragment['kind'], string> = {
  paragraph: '段落',
  heading: '小标题',
  list_item: '列表项',
  quote: '引用',
}

const ALLOWED_HTML_TAGS = new Set([
  'p',
  'br',
  'strong',
  'b',
  'em',
  'i',
  'u',
  's',
  'h2',
  'h3',
  'h4',
  'ul',
  'ol',
  'li',
  'blockquote',
  'a',
  'img',
  'figure',
  'figcaption',
  'table',
  'thead',
  'tbody',
  'tr',
  'th',
  'td',
  'code',
  'pre',
  'hr',
])

/** 一律连内容移除的危险元素；白名单外的其他标签只剥壳保留文本。 */
const DROP_WITH_CONTENT = new Set([
  'script',
  'style',
  'iframe',
  'object',
  'embed',
  'form',
  'input',
  'link',
  'meta',
])

const ALLOWED_ATTRIBUTES: Record<string, readonly string[]> = {
  a: ['href', 'title', 'rel', 'target'],
  img: ['src', 'alt', 'width', 'height'],
  td: ['colspan', 'rowspan'],
  th: ['colspan', 'rowspan'],
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

function renderInlineText(text: string): string {
  return escapeHtml(text).replaceAll('\n', '<br>')
}

/** 连续列表项合并成一个 ul；空文本片段被跳过。 */
export function serializeRichText(fragments: readonly RichTextFragment[]): string {
  const html: string[] = []
  const listItems: string[] = []

  function flushList(): void {
    if (listItems.length === 0) return
    html.push(`<ul>${listItems.map((item) => `<li>${item}</li>`).join('')}</ul>`)
    listItems.length = 0
  }

  for (const fragment of fragments) {
    if (fragment.text.trim().length === 0) continue
    if (fragment.kind === 'list_item') {
      listItems.push(renderInlineText(fragment.text))
      continue
    }

    flushList()
    if (fragment.kind === 'heading') {
      html.push(`<h${fragment.level}>${renderInlineText(fragment.text)}</h${fragment.level}>`)
    } else if (fragment.kind === 'quote') {
      html.push(`<blockquote>${renderInlineText(fragment.text)}</blockquote>`)
    } else {
      html.push(`<p>${renderInlineText(fragment.text)}</p>`)
    }
  }

  flushList()
  return html.join('')
}

/** 结构化片段能无损表达的元素：段落、小标题、无序列表、引用与换行。 */
const SUPPORTED_RICH_TEXT_TAGS = new Set(['p', 'h2', 'h3', 'h4', 'ul', 'li', 'blockquote', 'br'])

/** 读取元素内可见文本，并把 br 保留为换行，避免编辑器自己的序列化结果往返丢失换行。 */
function readElementText(element: Element): string {
  let text = ''
  for (const node of [...element.childNodes]) {
    if (node.nodeType === 3) {
      text += node.textContent ?? ''
      continue
    }
    if (node.nodeType !== 1) continue
    const child = node as Element
    if (child.tagName.toLowerCase() === 'br') text += '\n'
    else text += readElementText(child)
  }
  return text
}

export interface RichTextCompatibility {
  /** 编辑器无法保留、保存时会被移除或降级的标签（去重排序）。 */
  readonly unsupportedTags: readonly string[]
}

/**
 * 检测 body_html 中编辑器无法无损表达的元素。
 * 图片、表格、有序列表、内联加粗/链接、代码块等都会在保存时丢失，
 * 编辑器据此展示可见警告并要求用户明确确认，不能静默降级。
 */
export function detectUnsupportedRichText(html: string): RichTextCompatibility {
  if (html.trim().length === 0 || typeof DOMParser === 'undefined') {
    return { unsupportedTags: [] }
  }

  const documentObject = new DOMParser().parseFromString(html, 'text/html')
  const tags = new Set<string>()

  // 遇到无法表达的元素只记录最外层标签：table 内部不会再逐个报 tr/td，
  // 提示列表保持可读；支持的容器继续向下检查内联格式。
  function collectUnsupported(parent: Element): void {
    for (const element of [...parent.children]) {
      const tag = element.tagName.toLowerCase()
      if (SUPPORTED_RICH_TEXT_TAGS.has(tag)) {
        collectUnsupported(element)
      } else {
        tags.add(tag)
      }
    }
  }

  collectUnsupported(documentObject.body)
  return { unsupportedTags: [...tags].sort() }
}

/**
 * 把服务端清洗后的 HTML 还原为可编辑片段。只识别编辑器产生的
 * 小标题/段落/列表项/引用；图片、表格、内联格式等无法表达的内容会被降级，
 * 编辑器必须先用 detectUnsupportedRichText 提示用户，不能静默保存。
 */
export function parseRichTextHtml(html: string): RichTextFragment[] {
  if (html.trim().length === 0 || typeof DOMParser === 'undefined') return []

  const documentObject = new DOMParser().parseFromString(html, 'text/html')
  const fragments: RichTextFragment[] = []

  function pushText(kind: RichTextFragment['kind'], text: string, level?: RichTextHeadingLevel): void {
    const trimmed = text.trim()
    if (trimmed.length === 0) return
    if (kind === 'heading') {
      if (level !== undefined) fragments.push({ kind, level, text: trimmed })
      return
    }
    fragments.push({ kind, text: trimmed })
  }

  for (const node of [...documentObject.body.childNodes]) {
    if (node.nodeType === 3) {
      pushText('paragraph', node.textContent ?? '')
      continue
    }
    if (node.nodeType !== 1) continue

    const element = node as Element
    const tag = element.tagName.toLowerCase()
    if (DROP_WITH_CONTENT.has(tag)) continue

    if (tag === 'h2' || tag === 'h3' || tag === 'h4') {
      pushText('heading', readElementText(element), Number(tag.slice(1)) as RichTextHeadingLevel)
    } else if (tag === 'ul' || tag === 'ol') {
      for (const item of element.querySelectorAll(':scope > li')) {
        pushText('list_item', readElementText(item))
      }
    } else if (tag === 'blockquote') {
      pushText('quote', readElementText(element))
    } else {
      pushText('paragraph', readElementText(element))
    }
  }

  return fragments
}

function isSafeHref(value: string): boolean {
  return /^(?:https?:\/\/|mailto:|\/(?!\/))/i.test(value)
}

function isSafeImageSrc(value: string): boolean {
  return /^(?:https:\/\/|\/(?!\/))/i.test(value)
}

export interface SanitizedArticleHtml {
  readonly html: string
  /** 被移除的危险元素/属性数量；用于 mock 服务端记录与测试断言。 */
  readonly removed: number
}

/**
 * mock 服务端写入前的白名单清洗，对齐 spec 9.3：
 * 只保留 p/h2-h4/ul/ol/li/blockquote/a/img/table 等白名单标签；剥离事件属性、
 * style、javascript:/data: URL；script/style/iframe 等连内容移除。
 * 清洗后为空视为不可保存，避免把危险内容静默存成空壳。
 */
export function sanitizeArticleHtml(html: string): SanitizedArticleHtml {
  if (typeof DOMParser === 'undefined') {
    throw new ValidationError('当前环境无法解析富文本 HTML，已拒绝保存')
  }

  const documentObject = new DOMParser().parseFromString(html, 'text/html')
  const target = new DOMParser().parseFromString('<!doctype html><html><body></body></html>', 'text/html')
  const state = { removed: 0 }

  function cleanNode(node: Node): Node | null {
    if (node.nodeType === 3) return target.createTextNode(node.textContent ?? '')
    if (node.nodeType !== 1) {
      state.removed += 1
      return null
    }

    const element = node as Element
    const tag = element.tagName.toLowerCase()
    if (DROP_WITH_CONTENT.has(tag)) {
      state.removed += 1
      return null
    }

    if (!ALLOWED_HTML_TAGS.has(tag)) {
      state.removed += 1
      const fragment = target.createDocumentFragment()
      for (const child of [...element.childNodes]) {
        const cleaned = cleanNode(child)
        if (cleaned) fragment.append(cleaned)
      }
      return fragment
    }

    const cleanedElement = target.createElement(tag)
    const allowed = ALLOWED_ATTRIBUTES[tag] ?? []
    for (const attribute of [...element.attributes]) {
      const name = attribute.name.toLowerCase()
      const value = attribute.value
      const allowedValue =
        allowed.includes(name) &&
        (name !== 'href' || isSafeHref(value)) &&
        (name !== 'src' || isSafeImageSrc(value)) &&
        (name !== 'target' || value === '_blank' || value === '_self') &&
        ((name !== 'width' && name !== 'height' && name !== 'colspan' && name !== 'rowspan') ||
          /^\d+$/.test(value))
      if (!allowedValue) {
        state.removed += 1
        continue
      }
      cleanedElement.setAttribute(name, value)
    }
    if (tag === 'a' && cleanedElement.getAttribute('target') === '_blank') {
      cleanedElement.setAttribute('rel', 'noopener noreferrer')
    }

    for (const child of [...element.childNodes]) {
      const cleaned = cleanNode(child)
      if (cleaned) cleanedElement.append(cleaned)
    }
    return cleanedElement
  }

  const body = target.body
  for (const node of [...documentObject.body.childNodes]) {
    const cleaned = cleanNode(node)
    if (cleaned) body.append(cleaned)
  }

  return { html: body.innerHTML, removed: state.removed }
}

const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const RESERVED_SLUGS = new Set([
  'api',
  'public',
  'preview',
  'admin',
  'media',
  'articles',
  'pages',
  'sitemap',
  'robots',
  'healthz',
])

export function validateArticleSlug(slug: string): string | undefined {
  if (slug.length === 0) return 'slug 不能为空'
  if (slug.length > 80) return 'slug 最多 80 个字符'
  if (!SLUG_PATTERN.test(slug)) return 'slug 只能包含小写字母、数字和连字符'
  if (RESERVED_SLUGS.has(slug)) return 'slug 是系统保留字，请更换'
  return undefined
}

export function buildArticlePath(channelPath: string | undefined, slug: string): string {
  const base = (channelPath ?? '').replace(/\/+$/, '')
  return `${base}/${slug}`
}

export interface SeoForm {
  title: string
  description: string
  canonicalUrl: string
  ogTitle: string
  ogDescription: string
  ogImageUrl: string
  noindex: boolean
}

export function createEmptySeoForm(): SeoForm {
  return {
    title: '',
    description: '',
    canonicalUrl: '',
    ogTitle: '',
    ogDescription: '',
    ogImageUrl: '',
    noindex: false,
  }
}

function optionalString(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value : null
}

export function normalizeSeoMeta(seo: SeoMeta | undefined): SeoMeta {
  return {
    title: optionalString(seo?.title),
    description: optionalString(seo?.description),
    canonical_url: optionalString(seo?.canonical_url),
    og_title: optionalString(seo?.og_title),
    og_description: optionalString(seo?.og_description),
    og_image_url: optionalString(seo?.og_image_url),
    noindex: seo?.noindex === true,
  }
}

export function seoMetaToForm(seo: SeoMeta | undefined): SeoForm {
  const normalized = normalizeSeoMeta(seo)
  return {
    title: normalized.title ?? '',
    description: normalized.description ?? '',
    canonicalUrl: normalized.canonical_url ?? '',
    ogTitle: normalized.og_title ?? '',
    ogDescription: normalized.og_description ?? '',
    ogImageUrl: normalized.og_image_url ?? '',
    noindex: normalized.noindex,
  }
}

export function formToSeoMeta(form: SeoForm): SeoMeta {
  return {
    title: optionalString(form.title),
    description: optionalString(form.description),
    canonical_url: optionalString(form.canonicalUrl),
    og_title: optionalString(form.ogTitle),
    og_description: optionalString(form.ogDescription),
    og_image_url: optionalString(form.ogImageUrl),
    noindex: form.noindex,
  }
}

const ABSOLUTE_HTTP_URL = /^https?:\/\/[^\s]+$/

export function validateSeoForm(form: SeoForm): Record<string, string> {
  const errors: Record<string, string> = {}
  if (form.title.length > 70) errors['seo.title'] = 'meta title 最多 70 个字符'
  if (form.description.length > 300) errors['seo.description'] = 'meta description 最多 300 个字符'
  if (form.ogTitle.length > 70) errors['seo.ogTitle'] = 'og:title 最多 70 个字符'
  if (form.ogDescription.length > 300) {
    errors['seo.ogDescription'] = 'og:description 最多 300 个字符'
  }
  if (form.canonicalUrl.length > 0 && !ABSOLUTE_HTTP_URL.test(form.canonicalUrl)) {
    errors['seo.canonicalUrl'] = 'canonical URL 必须是 http(s) 绝对地址'
  }
  if (form.ogImageUrl.length > 0 && !ABSOLUTE_HTTP_URL.test(form.ogImageUrl)) {
    errors['seo.ogImageUrl'] = 'og:image URL 必须是 http(s) 绝对地址'
  }
  return errors
}

export interface ArticleForm {
  title: string
  slug: string
  channelId: string
  summary: string
  coverMediaId: string | null
  tagIds: string[]
  seo: SeoForm
  fragments: RichTextFragment[]
}

export function createEmptyArticleForm(channelId = ''): ArticleForm {
  return {
    title: '',
    slug: '',
    channelId,
    summary: '',
    coverMediaId: null,
    tagIds: [],
    seo: createEmptySeoForm(),
    fragments: [{ kind: 'paragraph', text: '' }],
  }
}

export function articleToForm(article: ArticleDetail): ArticleForm {
  return {
    title: article.title,
    slug: article.slug,
    channelId: article.channel_id,
    summary: article.summary,
    coverMediaId: article.cover_media_id,
    tagIds: article.tags.map((tag) => tag.id),
    seo: seoMetaToForm(article.seo),
    fragments: parseRichTextHtml(article.body_html),
  }
}

/** 表单校验覆盖 spec 5.4/9.3 的必填、长度、slug 与 SEO URL 约束。 */
export function validateArticleForm(form: ArticleForm): Record<string, string> {
  const errors: Record<string, string> = {}
  const title = form.title.trim()
  if (title.length === 0) errors.title = '标题不能为空'
  else if (title.length > 200) errors.title = '标题最多 200 个字符'

  const slugError = validateArticleSlug(form.slug.trim())
  if (slugError) errors.slug = slugError

  if (form.channelId.trim().length === 0) errors.channelId = '请选择所属频道'
  if (form.summary.length > 500) errors.summary = '摘要最多 500 个字符'
  if (form.tagIds.length > 30) errors.tags = '标签最多 30 个'
  if (serializeRichText(form.fragments).length === 0) {
    errors.body = '正文至少需要一个非空片段'
  }

  return { ...errors, ...validateSeoForm(form.seo) }
}

export function formToCreateRequest(form: ArticleForm): ArticleCreateRequest {
  return {
    channel_id: form.channelId,
    title: form.title.trim(),
    slug: form.slug.trim(),
    summary: form.summary.trim(),
    body_html: serializeRichText(form.fragments),
    cover_media_id: form.coverMediaId,
    tag_ids: [...new Set(form.tagIds)],
    seo: formToSeoMeta(form.seo),
  }
}

export function formToUpdateRequest(form: ArticleForm, revision: number): ArticleUpdateRequest {
  return { ...formToCreateRequest(form), revision }
}

/** 仓库层用合并后的值再做一次与编辑器相同的校验，模拟服务端复验。 */
export function validateArticleWrite(values: {
  title: string
  slug: string
  summary: string
  bodyHtml: string
  channelId: string
  tagIds: readonly string[]
  seo: SeoMeta
}): void {
  if (values.title.trim().length === 0 || values.title.trim().length > 200) {
    throw new ValidationError('标题不能为空且最多 200 个字符')
  }
  const slugError = validateArticleSlug(values.slug.trim())
  if (slugError) throw new ValidationError(slugError)
  if (values.channelId.trim().length === 0) throw new ValidationError('请选择所属频道')
  if (values.summary.length > 500) throw new ValidationError('摘要最多 500 个字符')
  if (values.tagIds.length > 30) throw new ValidationError('标签最多 30 个')
  if (values.bodyHtml.trim().length === 0) throw new ValidationError('正文不能为空')
  if (values.bodyHtml.length > 200_000) throw new ValidationError('正文最多 200,000 个字符')

  const form = seoMetaToForm(values.seo)
  const seoErrors = Object.values(validateSeoForm(form))
  if (seoErrors.length > 0) throw new ValidationError(seoErrors[0] as string)
}

export function toArticleSummary(article: ArticleDetail): ArticleSummary {
  return {
    id: article.id,
    site_id: article.site_id,
    channel_id: article.channel_id,
    title: article.title,
    slug: article.slug,
    path: article.path,
    summary: article.summary,
    status: article.status,
    cover_media_id: article.cover_media_id,
    revision: article.revision,
    author: article.author,
    tags: article.tags,
    published_at: article.published_at,
    updated_at: article.updated_at,
  }
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function readNonEmptyString(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined
}

/**
 * 读取 localStorage 缓存时逐字段校验文章结构；结构损坏的条目会被丢弃，
 * 编辑器不会把半截数据当成可保存文档。正文在恢复时重新执行白名单清洗。
 */
export function sanitizeArticleDetail(value: unknown): ArticleDetail | undefined {
  if (!isPlainRecord(value)) return undefined

  const id = readNonEmptyString(value.id)
  const siteId = readNonEmptyString(value.site_id)
  const channelId = readNonEmptyString(value.channel_id)
  const title = readNonEmptyString(value.title)
  const slug = readNonEmptyString(value.slug)
  const path = readNonEmptyString(value.path)
  const summary = typeof value.summary === 'string' ? value.summary : undefined
  const bodyHtml = typeof value.body_html === 'string' ? value.body_html : undefined
  const createdAt = readNonEmptyString(value.created_at)
  const updatedAt = readNonEmptyString(value.updated_at)
  if (
    !id ||
    !siteId ||
    !channelId ||
    !title ||
    !slug ||
    !path ||
    summary === undefined ||
    bodyHtml === undefined ||
    !createdAt ||
    !updatedAt
  ) {
    return undefined
  }

  if (!Number.isInteger(value.revision) || (value.revision as number) < 1) return undefined
  if (!CONTENT_STATUSES.includes(value.status as ContentStatus)) return undefined
  if (value.cover_media_id !== null && typeof value.cover_media_id !== 'string') return undefined
  if (value.published_at !== null && typeof value.published_at !== 'string') return undefined

  const author = value.author
  if (
    !isPlainRecord(author) ||
    typeof author.id !== 'string' ||
    typeof author.display_name !== 'string'
  ) {
    return undefined
  }

  if (!Array.isArray(value.tags)) return undefined
  const tags: TagRef[] = []
  for (const tag of value.tags) {
    if (
      !isPlainRecord(tag) ||
      typeof tag.id !== 'string' ||
      typeof tag.name !== 'string' ||
      typeof tag.slug !== 'string'
    ) {
      return undefined
    }
    tags.push({ id: tag.id, name: tag.name, slug: tag.slug })
  }

  let sanitizedBody: string
  try {
    sanitizedBody = sanitizeArticleHtml(bodyHtml).html
  } catch {
    return undefined
  }
  if (sanitizedBody.trim().length === 0) return undefined

  return {
    id,
    site_id: siteId,
    channel_id: channelId,
    title,
    slug,
    path,
    summary,
    status: value.status as ContentStatus,
    cover_media_id: value.cover_media_id as string | null,
    revision: value.revision as number,
    author: { id: author.id, display_name: author.display_name },
    tags,
    published_at: value.published_at as string | null,
    updated_at: updatedAt,
    body_html: sanitizedBody,
    seo: normalizeSeoMeta(isPlainRecord(value.seo) ? (value.seo as unknown as SeoMeta) : undefined),
    created_at: createdAt,
  }
}

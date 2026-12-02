import { isRecord, isSafeHref, type BlockNode } from '@cms/blocks'
import demoSnapshot from '../../fixtures/demo-release.json'
import { flattenChannels } from './channels'
import { parseRedirects } from './redirects'
import type {
  ChangeFreq,
  ChannelView,
  NavItem,
  Organization,
  SeoDefaults,
  SeoMeta,
  SiteArticleRecord,
  SitePageRecord,
  SiteSnapshotBundle,
  SitemapDocument,
  SitemapEntryRecord,
  TagRef,
} from './types'

const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const PATH_PATTERN = /^\/[a-z0-9/_-]*$/
const MAX_SLUG_LENGTH = 80
/** spec 8.2 保留字不可用于 slug；与后端 RESERVED_SLUGS 保持一致。 */
const RESERVED_SLUGS = new Set([
  'api',
  'public',
  'preview',
  'admin',
  'assets',
  'media',
  'sitemap',
  'robots',
  'healthz',
])
const CHANGEFREQS = new Set(['daily', 'weekly', 'monthly', 'yearly'])
const HTTP_URL_PATTERN = /^https?:\/\/[^\s]+$/i
const DOMAIN_PATTERN = /^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?(?::\d+)?$/i

export class SnapshotValidationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SnapshotValidationError'
  }
}

/**
 * 读取构建期发布快照。Vite 在构建/开发时把 `CMS_SITE_SNAPSHOT` 文件内容注入
 * `__CMS_SITE_SNAPSHOT_JSON__`；未配置时退回仓库内的演示快照，保证本地开发与
 * CI 构建可用。生产构建必须注入真实发布批次（只含已发布内容）。
 */
export function loadSnapshotBundle(): SiteSnapshotBundle {
  const injected = readInjectedSnapshot()
  if (injected) return parseSnapshotBundle(injected)
  return parseSnapshotBundle(demoSnapshot)
}

function readInjectedSnapshot(): unknown {
  if (typeof __CMS_SITE_SNAPSHOT_JSON__ !== 'string' || __CMS_SITE_SNAPSHOT_JSON__.trim() === '') {
    return undefined
  }
  try {
    return JSON.parse(__CMS_SITE_SNAPSHOT_JSON__)
  } catch (error) {
    throw new SnapshotValidationError(`发布快照 JSON 无法解析：${String(error)}`)
  }
}

/**
 * 把快照包归一化为渲染层结构：
 * - 站点导航接受 `{items, revision}` 与 M3 的裸数组两种形态；
 * - 只保留 `status` 为 published（或未声明 status）的条目，草稿/待审/下线不入构建；
 * - 路径、slug、重定向做格式校验，冲突或非法数据让构建失败。
 */
export function parseSnapshotBundle(raw: unknown): SiteSnapshotBundle {
  if (!isRecord(raw)) throw new SnapshotValidationError('发布快照必须是对象')

  const site = parseSite(raw.site)
  const channels = parseChannels(raw.channels)
  const pages: SitePageRecord[] = []
  const articles: SiteArticleRecord[] = []
  const items = raw.items
  if (!Array.isArray(items)) throw new SnapshotValidationError('发布快照的 items 必须是数组')

  for (const [index, item] of items.entries()) {
    if (!isRecord(item)) throw new SnapshotValidationError(`第 ${index + 1} 个发布条目不是对象`)
    // status 只为防御性校验：M3 发布条目按定义已是 published，出现其他状态说明输入被污染。
    if (typeof item.status === 'string' && item.status !== 'published') continue

    if (item.resource_type === 'page') pages.push(parsePage(item, index))
    else if (item.resource_type === 'article') articles.push(parseArticle(item, index))
    // 未知资源类型属于未来扩展，构建跳过而不是中断。
  }

  assertUniquePaths(site, channels, pages, articles)
  assertUniqueContentSlugs(pages, articles)

  return Object.freeze({
    releaseId: typeof raw.release_id === 'string' ? raw.release_id : undefined,
    site,
    channels,
    pages: Object.freeze(pages),
    articles: Object.freeze(articles),
    redirects: Object.freeze(parseRedirects(raw.redirects)),
    sitemap: parseSitemap(raw.sitemap),
  })
}

function parseSite(value: unknown): SiteSnapshotBundle['site'] {
  if (!isRecord(value)) throw new SnapshotValidationError('发布快照缺少 site 配置')

  const name = readRequiredString(value.name, 'site.name')
  const domain = readRequiredString(value.domain, 'site.domain')
  if (!DOMAIN_PATTERN.test(domain)) {
    throw new SnapshotValidationError(`site.domain 非法：${domain}`)
  }

  return Object.freeze({
    id: readOptionalString(value.id) ?? 'site',
    name,
    domain,
    locale: readOptionalString(value.locale) ?? 'zh-CN',
    navigation: parseNavigation(value.navigation),
    seoDefaults: parseSeoDefaults(value.seo_defaults),
    organization: parseOrganization(value.organization),
    updatedAt: readOptionalString(value.updated_at),
  })
}

/** M3 站点快照的 navigation 是裸链接数组，契约 PublicSite 则是 `{items, revision}`。 */
function parseNavigation(value: unknown): readonly NavItem[] {
  const rawItems = Array.isArray(value)
    ? value
    : isRecord(value) && Array.isArray(value.items)
      ? value.items
      : []
  const items: NavItem[] = []

  for (const [index, item] of rawItems.entries()) {
    if (!isRecord(item)) continue
    const label = readOptionalString(item.label)
    const url = typeof item.url === 'string' ? item.url.trim() : ''
    if (!label || !isSafeHref(url)) continue
    items.push({ id: readOptionalString(item.id) ?? `nav-${index + 1}`, label, url })
  }

  return Object.freeze(items)
}

function parseSeoDefaults(value: unknown): SeoDefaults {
  if (!isRecord(value)) return Object.freeze({})

  const defaults: { title_suffix?: string; default_description?: string; default_og_image_url?: string } = {}
  if (typeof value.title_suffix === 'string') defaults.title_suffix = value.title_suffix
  if (typeof value.default_description === 'string') {
    defaults.default_description = value.default_description
  }
  if (typeof value.default_og_image_url === 'string' && HTTP_URL_PATTERN.test(value.default_og_image_url)) {
    defaults.default_og_image_url = value.default_og_image_url
  }
  return Object.freeze(defaults)
}

function parseOrganization(value: unknown): Organization {
  if (!isRecord(value)) throw new SnapshotValidationError('site.organization 缺失，无法输出 Organization JSON-LD')

  const name = readRequiredString(value.name, 'site.organization.name')
  const url = readRequiredString(value.url, 'site.organization.url')
  if (!HTTP_URL_PATTERN.test(url)) {
    throw new SnapshotValidationError(`site.organization.url 必须是 http(s) 绝对地址：${url}`)
  }

  const organization: {
    name: string
    url: string
    logo_url?: string
    same_as?: string[]
  } = { name, url }
  if (typeof value.logo_url === 'string' && HTTP_URL_PATTERN.test(value.logo_url)) {
    organization.logo_url = value.logo_url
  }
  if (Array.isArray(value.same_as)) {
    const sameAs = value.same_as.filter(
      (item): item is string => typeof item === 'string' && HTTP_URL_PATTERN.test(item),
    )
    if (sameAs.length > 0) organization.same_as = sameAs
  }

  return Object.freeze(organization)
}

function parseChannels(value: unknown): ChannelView[] {
  if (value === undefined || value === null) return []
  if (!Array.isArray(value)) throw new SnapshotValidationError('channels 必须是数组')
  return value.map((item, index) => parseChannel(item, index))
}

function parseChannel(value: unknown, index: number): ChannelView {
  if (!isRecord(value)) throw new SnapshotValidationError(`第 ${index + 1} 个频道不是对象`)

  const slug = readRequiredSlug(value.slug, `channels[${index}].slug`)
  const path = readContentPath(value.path, `channels[${index}].path`, slug, false)
  return Object.freeze({
    id: readRequiredString(value.id, `channels[${index}].id`),
    name: readRequiredString(value.name, `channels[${index}].name`),
    slug,
    path,
    description: readOptionalString(value.description),
    children: Array.isArray(value.children)
      ? Object.freeze(value.children.map((child, childIndex) => parseChannel(child, childIndex)))
      : Object.freeze([]),
  })
}

function parsePage(value: Record<string, unknown>, index: number): SitePageRecord {
  const slug = readRequiredSlug(value.slug, `items[${index}].slug`)
  return Object.freeze({
    kind: 'page',
    title: readRequiredString(value.title, `items[${index}].title`),
    slug,
    path: readContentPath(value.path, `items[${index}].path`, slug, true),
    blocks: Object.freeze(parseBlocks(value.blocks)),
    seo: parseSeo(value.seo),
    publishedAt: readRequiredString(value.published_at, `items[${index}].published_at`),
    updatedAt: readRequiredString(value.updated_at, `items[${index}].updated_at`),
  })
}

function parseArticle(value: Record<string, unknown>, index: number): SiteArticleRecord {
  const slug = readRequiredSlug(value.slug, `items[${index}].slug`)
  const coverUrl = readOptionalString(value.cover_url)
  const authorName = readOptionalString(value.author_name)
  const record: {
    kind: 'article'
    title: string
    slug: string
    path: string
    summary: string
    bodyHtml: string
    seo: SeoMeta
    tags: readonly TagRef[]
    publishedAt: string
    updatedAt: string
    channelId?: string
    coverUrl?: string
    authorName?: string
  } = {
    kind: 'article',
    title: readRequiredString(value.title, `items[${index}].title`),
    slug,
    path: readContentPath(value.path, `items[${index}].path`, slug, false),
    summary: readOptionalString(value.summary) ?? '',
    bodyHtml: readOptionalString(value.body_html) ?? '',
    seo: parseSeo(value.seo),
    tags: parseTags(value.tags),
    publishedAt: readRequiredString(value.published_at, `items[${index}].published_at`),
    updatedAt: readRequiredString(value.updated_at, `items[${index}].updated_at`),
    channelId: readOptionalString(value.channel_id),
  }
  if (coverUrl) record.coverUrl = coverUrl
  if (authorName) record.authorName = authorName
  return Object.freeze(record)
}

function parseTags(value: unknown): readonly TagRef[] {
  if (!Array.isArray(value)) return Object.freeze([])
  return Object.freeze(
    value.flatMap((item): TagRef[] => {
      if (!isRecord(item)) return []
      const name = readOptionalString(item.name)
      const slug = typeof item.slug === 'string' && SLUG_PATTERN.test(item.slug) ? item.slug : undefined
      if (!name || !slug) return []
      return [{ id: readOptionalString(item.id) ?? slug, name, slug }]
    }),
  )
}

/** SEO 字段缺省即 null；noindex 缺省 false，避免把空值渲染成字符串 "null"。 */
function parseSeo(value: unknown): SeoMeta {
  if (!isRecord(value)) return Object.freeze({ noindex: false })

  return Object.freeze({
    title: readOptionalString(value.title) ?? null,
    description: readOptionalString(value.description) ?? null,
    canonical_url: readOptionalString(value.canonical_url) ?? null,
    og_title: readOptionalString(value.og_title) ?? null,
    og_description: readOptionalString(value.og_description) ?? null,
    og_image_url: readOptionalString(value.og_image_url) ?? null,
    noindex: value.noindex === true,
  })
}

function parseSitemap(value: unknown): SitemapDocument | undefined {
  if (!isRecord(value) || !Array.isArray(value.entries)) return undefined

  const siteUrl = readOptionalString(value.site_url) ?? ''
  const entries: SitemapEntryRecord[] = value.entries.map((entry, index) => {
    if (!isRecord(entry)) throw new SnapshotValidationError(`sitemap.entries[${index}] 不是对象`)
    const loc = readRequiredString(entry.loc, `sitemap.entries[${index}].loc`)
    if (!HTTP_URL_PATTERN.test(loc)) {
      throw new SnapshotValidationError(`sitemap.entries[${index}].loc 必须是 http(s) 绝对地址`)
    }
    const changefreq = entry.changefreq
    if (typeof changefreq !== 'string' || !CHANGEFREQS.has(changefreq)) {
      throw new SnapshotValidationError(`sitemap.entries[${index}].changefreq 非法`)
    }
    const priority = entry.priority
    if (typeof priority !== 'number' || priority < 0 || priority > 1) {
      throw new SnapshotValidationError(`sitemap.entries[${index}].priority 必须在 0-1 之间`)
    }
    return Object.freeze({
      loc,
      lastmod: readRequiredString(entry.lastmod, `sitemap.entries[${index}].lastmod`),
      changefreq: changefreq as ChangeFreq,
      priority,
    })
  })

  return Object.freeze({ siteUrl, entries: Object.freeze(entries) })
}

/** 页面、文章、频道共用一套站点内路径；重复路径会让路由与 canonical 产生歧义。 */
function assertUniquePaths(
  site: SiteSnapshotBundle['site'],
  channels: readonly ChannelView[],
  pages: readonly SitePageRecord[],
  articles: readonly SiteArticleRecord[],
): void {
  const seen = new Map<string, string>()
  const register = (path: string, label: string): void => {
    const existing = seen.get(path)
    if (existing) {
      throw new SnapshotValidationError(`路径 ${path} 同时被 ${existing} 与 ${label} 占用`)
    }
    seen.set(path, label)
  }

  for (const channel of flattenChannels(channels)) register(channel.path, `频道 ${channel.name}`)
  for (const page of pages) register(page.path, `页面 ${page.title}`)
  for (const article of articles) register(article.path, `文章 ${article.title}`)

  // 首页必须存在于页面快照中，否则构建出的 / 没有内容可渲染。
  if (!pages.some((page) => page.path === '/')) {
    throw new SnapshotValidationError(`站点 ${site.name} 缺少 path 为 / 的首页发布快照`)
  }
}

/** 页面与文章共享站点内 slug 命名空间（spec 8.2），重复会让公开端按 slug 查询产生歧义。 */
function assertUniqueContentSlugs(
  pages: readonly SitePageRecord[],
  articles: readonly SiteArticleRecord[],
): void {
  const seen = new Map<string, string>()
  const register = (slug: string, label: string): void => {
    const existing = seen.get(slug)
    if (existing) {
      throw new SnapshotValidationError(`slug ${slug} 同时被 ${existing} 与 ${label} 占用`)
    }
    seen.set(slug, label)
  }

  for (const page of pages) register(page.slug, `页面 ${page.title}`)
  for (const article of articles) register(article.slug, `文章 ${article.title}`)
}

/**
 * 区块只保留协议字段；缺字段或结构损坏的区块继续传给 BlockRenderer，
 * 由渲染层输出降级占位，而不是让整页构建失败。
 */
function parseBlocks(value: unknown): BlockNode[] {
  if (!Array.isArray(value)) return []

  return value.flatMap((item): BlockNode[] => {
    if (!isRecord(item)) return []
    return [
      {
        id: typeof item.id === 'string' ? item.id : undefined,
        type: typeof item.type === 'string' ? item.type : undefined,
        schema_version: typeof item.schema_version === 'string' ? item.schema_version : undefined,
        config: isRecord(item.config) ? item.config : undefined,
        slots: isRecord(item.slots) ? item.slots : undefined,
      },
    ]
  })
}

function readRequiredString(value: unknown, field: string): string {
  const text = readOptionalString(value)
  if (!text) throw new SnapshotValidationError(`${field} 必须是非空字符串`)
  return text
}

function readOptionalString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : undefined
}

function readRequiredSlug(value: unknown, field: string): string {
  if (typeof value !== 'string' || !SLUG_PATTERN.test(value)) {
    throw new SnapshotValidationError(`${field} 不是合法 slug：${String(value)}`)
  }
  if (value.length > MAX_SLUG_LENGTH) {
    throw new SnapshotValidationError(`${field} 超过 ${MAX_SLUG_LENGTH} 字符：${value}`)
  }
  if (RESERVED_SLUGS.has(value)) {
    throw new SnapshotValidationError(`${field} 使用了保留字 slug：${value}`)
  }
  return value
}

/** 折叠重复斜杠并去掉尾部斜杠，再做契约 Path 字符集校验。 */
function normalizeSnapshotPath(value: unknown, field: string): string {
  if (typeof value !== 'string' || !value.trim().startsWith('/')) {
    throw new SnapshotValidationError(`${field} 不是合法站点路径：${String(value)}`)
  }

  let path = value.trim().replace(/\/{2,}/g, '/')
  if (path.length > 1) path = path.replace(/\/+$/, '')
  if (!PATH_PATTERN.test(path)) {
    throw new SnapshotValidationError(`${field} 不是合法站点路径：${String(value)}`)
  }
  return path
}

/**
 * 内容路径必须由频道路径 + slug 组成（首页除外），因此最后一段必须等于 slug；
 * 文章与频道不允许落在站点根路径。路径先做归一化再校验，避免 /about/ 与 /about 产生两份产物。
 */
function readContentPath(value: unknown, field: string, slug: string, allowRoot: boolean): string {
  const path = normalizeSnapshotPath(value, field)
  if (path === '/') {
    if (!allowRoot) throw new SnapshotValidationError(`${field} 不能是站点根路径`)
    return path
  }

  const lastSegment = path.split('/').filter((segment) => segment.length > 0).at(-1)
  if (lastSegment !== slug) {
    throw new SnapshotValidationError(`${field} 的最后一段必须与 slug ${slug} 一致：${path}`)
  }
  return path
}

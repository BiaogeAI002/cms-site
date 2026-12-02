import type { ArticleDetail, Channel, ContentStatus, RichTextFragment, Tag } from './article'
import { normalizeSeoMeta, serializeRichText } from './article'
import type { ContentCatalogRepository, SiteOption } from './catalog'
import { createMockCatalogRepository } from './catalog'
import { createMockArticleRepository, type ArticleRepository } from './mock-article-repository'
import { createMockMediaRepository, type MediaRepository } from './mock-media-repository'
import type { Media } from './media'
import {
  createMediaReferenceStore,
  type MediaReferenceSeed,
  type MediaReferenceStore,
} from './media-references'

/**
 * M2 演示数据：一个站点、三个频道、三个标签、四份媒体与五篇文章，
 * 覆盖 draft/pending_review/approved/published/offline 五种状态，供列表筛选、
 * 编辑器状态锁定与媒体引用删除提示使用。M4 换成真实 API 后整体删除。
 */
export const DEMO_SITE: SiteOption = {
  id: '11111111-1111-4111-8111-111111111111',
  name: '澄明科技',
}

const CREATED_AT = '2026-11-01T02:00:00.000Z'

export const DEMO_CHANNELS: readonly Channel[] = [
  {
    id: '22222222-2222-4222-8222-222222222222',
    site_id: DEMO_SITE.id,
    parent_id: null,
    name: '公司动态',
    slug: 'news',
    path: '/news',
    description: '公司新闻与行业观察',
    sort_order: 0,
    status: 'enabled',
    created_at: CREATED_AT,
    updated_at: '2026-11-20T02:00:00.000Z',
    revision: 3,
  },
  {
    id: '33333333-3333-4333-8333-333333333333',
    site_id: DEMO_SITE.id,
    parent_id: null,
    name: '产品指南',
    slug: 'guides',
    path: '/guides',
    description: '产品使用与最佳实践',
    sort_order: 1,
    status: 'enabled',
    created_at: CREATED_AT,
    updated_at: '2026-11-18T02:00:00.000Z',
    revision: 2,
  },
  {
    id: '44444444-4444-4444-8444-444444444444',
    site_id: DEMO_SITE.id,
    parent_id: null,
    name: '客户活动',
    slug: 'events',
    path: '/events',
    description: '线上线下活动信息',
    sort_order: 2,
    status: 'enabled',
    created_at: CREATED_AT,
    updated_at: '2026-11-16T02:00:00.000Z',
    revision: 1,
  },
]

export const DEMO_TAGS: readonly Tag[] = [
  {
    id: '55555555-5555-4555-8555-555555555555',
    name: '区块化',
    slug: 'blocks',
    created_at: CREATED_AT,
    revision: 1,
  },
  {
    id: '66666666-6666-4666-8666-666666666666',
    name: '内容运营',
    slug: 'operations',
    created_at: CREATED_AT,
    revision: 2,
  },
  {
    id: '77777777-7777-4777-8777-777777777777',
    name: '发布与回滚',
    slug: 'release',
    created_at: CREATED_AT,
    revision: 1,
  },
]

export const DEMO_CHANNEL_PATHS: Readonly<Record<string, string>> = Object.fromEntries(
  DEMO_CHANNELS.map((channel) => [channel.id, channel.path]),
)

export function demoMediaUrl(path: string, origin?: string): string {
  const base =
    origin ?? (typeof window !== 'undefined' ? window.location.origin : 'https://media.mock.local')
  return `${base}${path}`
}

const SHA_A = 'a'.repeat(64)
const SHA_B = 'b'.repeat(64)
const SHA_C = 'c'.repeat(64)
const SHA_D = 'd'.repeat(64)

export const DEMO_MEDIA: readonly Media[] = [
  {
    id: '88888888-8888-4888-8888-888888888888',
    site_id: DEMO_SITE.id,
    filename: 'cover-blocks.png',
    mime_type: 'image/png',
    size_bytes: 460,
    width: 1280,
    height: 720,
    url: demoMediaUrl('/media/cover-blocks.png'),
    alt_text: '区块化内容运营封面',
    sha256: SHA_A,
    created_at: '2026-11-22T03:00:00.000Z',
    revision: 1,
  },
  {
    id: '99999999-9999-4999-8999-999999999999',
    site_id: DEMO_SITE.id,
    filename: 'team-photo.png',
    mime_type: 'image/png',
    size_bytes: 528,
    width: 960,
    height: 640,
    url: demoMediaUrl('/media/team-photo.png'),
    alt_text: '团队协作照片',
    sha256: SHA_B,
    created_at: '2026-11-21T03:00:00.000Z',
    revision: 1,
  },
  {
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    site_id: DEMO_SITE.id,
    filename: 'brand-guide.pdf',
    mime_type: 'application/pdf',
    size_bytes: 150,
    width: null,
    height: null,
    url: demoMediaUrl('/media/brand-guide.pdf'),
    alt_text: null,
    sha256: SHA_C,
    created_at: '2026-11-20T03:00:00.000Z',
    revision: 1,
  },
  {
    id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    site_id: DEMO_SITE.id,
    filename: 'release-diagram.png',
    mime_type: 'image/png',
    size_bytes: 584,
    width: 800,
    height: 600,
    url: demoMediaUrl('/media/release-diagram.png'),
    alt_text: '发布批次示意',
    sha256: SHA_D,
    created_at: '2026-11-19T03:00:00.000Z',
    revision: 1,
  },
]

/**
 * 已存在的引用：文章封面与页面图片区块各引用一份媒体。
 * 文章仓库保存时也会把封面引用写入同一张表；种子先放入是为了在只打开媒体库
 * 时也能展示“被引用不可删”的准确来源。
 */
export const DEMO_MEDIA_REFERENCES: readonly MediaReferenceSeed[] = [
  {
    mediaId: DEMO_MEDIA[0]!.id,
    sourceKey: 'article:a1111111-1111-4111-8111-111111111111',
    label: '文章《区块化内容运营的五个实践》封面',
  },
  {
    mediaId: DEMO_MEDIA[1]!.id,
    sourceKey: 'page:page-home',
    label: '页面《企业官网首页》图片区块',
  },
]

const DEMO_AUTHOR: ArticleDetail['author'] = {
  id: 'user-editor',
  display_name: '内容编辑',
}

export interface DemoArticleSeedInput {
  readonly id: string
  readonly title: string
  readonly slug: string
  readonly channelId: string
  readonly summary: string
  readonly status: ContentStatus
  readonly revision: number
  readonly tagIds: readonly string[]
  readonly coverMediaId?: string | null
  readonly fragments: readonly RichTextFragment[]
  readonly publishedAt?: string | null
  readonly updatedAt: string
}

export function buildDemoArticle(input: DemoArticleSeedInput): ArticleDetail {
  const channel = DEMO_CHANNELS.find((item) => item.id === input.channelId)
  if (!channel) throw new Error(`演示文章引用了不存在的频道 ${input.channelId}`)
  const tags = input.tagIds.map((tagId) => {
    const tag = DEMO_TAGS.find((item) => item.id === tagId)
    if (!tag) throw new Error(`演示文章引用了不存在的标签 ${tagId}`)
    return { id: tag.id, name: tag.name, slug: tag.slug }
  })

  return {
    id: input.id,
    site_id: DEMO_SITE.id,
    channel_id: channel.id,
    title: input.title,
    slug: input.slug,
    path: `${channel.path}/${input.slug}`,
    summary: input.summary,
    status: input.status,
    cover_media_id: input.coverMediaId ?? null,
    revision: input.revision,
    author: { ...DEMO_AUTHOR },
    tags,
    published_at: input.publishedAt ?? null,
    updated_at: input.updatedAt,
    body_html: serializeRichText(input.fragments),
    seo: normalizeSeoMeta({
      title: input.title.slice(0, 70),
      description: input.summary.slice(0, 300),
      noindex: false,
    }),
    created_at: CREATED_AT,
  }
}

export const DEMO_ARTICLES: readonly ArticleDetail[] = [
  buildDemoArticle({
    id: 'a1111111-1111-4111-8111-111111111111',
    title: '区块化内容运营的五个实践',
    slug: 'blocks-practice',
    channelId: DEMO_CHANNELS[0]!.id,
    summary: '从页面装配、版本管理到发布快照，梳理可复用的落地方式。',
    status: 'draft',
    revision: 3,
    tagIds: [DEMO_TAGS[0]!.id, DEMO_TAGS[1]!.id],
    coverMediaId: DEMO_MEDIA[0]!.id,
    updatedAt: '2026-11-22T06:00:00.000Z',
    fragments: [
      { kind: 'heading', level: 2, text: '从模板到区块' },
      {
        kind: 'paragraph',
        text: '把内容结构沉淀为协议，再让编辑与发布围绕同一份数据运转。',
      },
      { kind: 'list_item', text: '区块 schema 只追加版本，历史内容持续可读' },
      { kind: 'list_item', text: '页面按有序区块装配，不引入任意 HTML/CSS' },
      { kind: 'quote', text: '运营调整版式不再依赖发版。' },
    ],
  }),
  buildDemoArticle({
    id: 'a2222222-2222-4222-8222-222222222222',
    title: '企业官网改版：从模板到组件',
    slug: 'rebuild-with-blocks',
    channelId: DEMO_CHANNELS[1]!.id,
    summary: '用受约束的区块协议替代一次性页面开发。',
    status: 'pending_review',
    revision: 2,
    tagIds: [DEMO_TAGS[1]!.id],
    updatedAt: '2026-11-21T06:00:00.000Z',
    fragments: [
      { kind: 'paragraph', text: '改版不再是重写一套模板，而是复用经过校验的组件。' },
      { kind: 'list_item', text: '组件版本可追踪' },
      { kind: 'list_item', text: '内容迁移有明确边界' },
    ],
  }),
  buildDemoArticle({
    id: 'a3333333-3333-4333-8333-333333333333',
    title: '内容发布的可回滚设计',
    slug: 'rollback-design',
    channelId: DEMO_CHANNELS[0]!.id,
    summary: '发布批次、快照与回滚指针如何配合。',
    status: 'published',
    revision: 5,
    tagIds: [DEMO_TAGS[2]!.id],
    publishedAt: '2026-11-18T08:00:00.000Z',
    updatedAt: '2026-11-18T08:00:00.000Z',
    fragments: [
      { kind: 'heading', level: 3, text: '快照不可变' },
      { kind: 'paragraph', text: '每次发布生成独立快照，回滚只切换线上指针。' },
    ],
  }),
  buildDemoArticle({
    id: 'a4444444-4444-4444-8444-444444444444',
    title: '线下活动回顾：内容团队的协作方式',
    slug: 'event-recap',
    channelId: DEMO_CHANNELS[2]!.id,
    summary: '活动结束后如何把素材快速变成可发布内容。',
    status: 'offline',
    revision: 2,
    tagIds: [DEMO_TAGS[1]!.id],
    updatedAt: '2026-11-15T06:00:00.000Z',
    fragments: [{ kind: 'paragraph', text: '活动回顾先沉淀事实，再进入审核与发布流程。' }],
  }),
  buildDemoArticle({
    id: 'a5555555-5555-4555-8555-555555555555',
    title: '审核通过：媒体库使用规范',
    slug: 'media-guide',
    channelId: DEMO_CHANNELS[1]!.id,
    summary: '上传前检查文件头、尺寸与引用关系。',
    status: 'approved',
    revision: 4,
    tagIds: [DEMO_TAGS[0]!.id],
    updatedAt: '2026-11-19T06:00:00.000Z',
    fragments: [
      { kind: 'paragraph', text: '媒体库只接受 JPEG、PNG、WebP、GIF 与 PDF。' },
      { kind: 'list_item', text: '禁止 SVG 与可执行文件' },
      { kind: 'list_item', text: '被内容引用的媒体不能直接删除' },
    ],
  }),
]

let referenceStore: MediaReferenceStore | undefined
let articleRepository: ArticleRepository | undefined
let mediaRepository: MediaRepository | undefined
let catalogRepository: ContentCatalogRepository | undefined

/** 懒加载单例：路由切换时保留当前会话的上传与编辑结果，且在测试导入时不写 localStorage。 */
function getReferenceStore(): MediaReferenceStore {
  referenceStore ??= createMediaReferenceStore(DEMO_MEDIA_REFERENCES)
  return referenceStore
}

export function getMockArticleRepository(): ArticleRepository {
  articleRepository ??= createMockArticleRepository(DEMO_ARTICLES, {
    siteId: DEMO_SITE.id,
    referenceStore: getReferenceStore(),
    channelPaths: DEMO_CHANNEL_PATHS,
    tags: DEMO_TAGS,
  })
  return articleRepository
}

export function getMockMediaRepository(): MediaRepository {
  mediaRepository ??= createMockMediaRepository(DEMO_MEDIA, {
    siteId: DEMO_SITE.id,
    referenceStore: getReferenceStore(),
  })
  return mediaRepository
}

export function getMockCatalogRepository(): ContentCatalogRepository {
  catalogRepository ??= createMockCatalogRepository({
    sites: [DEMO_SITE],
    channels: DEMO_CHANNELS,
    tags: DEMO_TAGS,
  })
  return catalogRepository
}

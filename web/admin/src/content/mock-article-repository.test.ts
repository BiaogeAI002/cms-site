import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ArticleCreateRequest, ArticleUpdateRequest } from './article'
import {
  DEMO_ARTICLES,
  DEMO_CHANNEL_PATHS,
  DEMO_CHANNELS,
  DEMO_MEDIA,
  DEMO_SITE,
  DEMO_TAGS,
} from './demo-content'
import { ConflictError, NotFoundError, ValidationError } from './errors'
import { createMockArticleRepository, type MockArticleRepositoryOptions } from './mock-article-repository'
import { createMediaReferenceStore } from './media-references'

const draft = DEMO_ARTICLES[0]!
const pending = DEMO_ARTICLES[1]!
const published = DEMO_ARTICLES[2]!

function createRepository(overrides: MockArticleRepositoryOptions = {}) {
  const referenceStore = overrides.referenceStore ?? createMediaReferenceStore()
  const repository = createMockArticleRepository(DEMO_ARTICLES, {
    persist: false,
    siteId: DEMO_SITE.id,
    referenceStore,
    channelPaths: DEMO_CHANNEL_PATHS,
    tags: DEMO_TAGS,
    idFactory: () => '11111111-2222-4333-8444-555555555555',
    now: () => new Date('2026-12-01T00:00:00.000Z'),
    ...overrides,
  })
  return { repository, referenceStore }
}

function createRequest(overrides: Partial<ArticleCreateRequest> = {}): ArticleCreateRequest {
  return {
    channel_id: DEMO_CHANNELS[0]!.id,
    title: '新文章',
    slug: 'new-post',
    summary: '摘要',
    body_html: '<p>正文</p>',
    cover_media_id: DEMO_MEDIA[0]!.id,
    tag_ids: [DEMO_TAGS[0]!.id],
    seo: { title: 'SEO 标题', noindex: false },
    ...overrides,
  }
}

beforeEach(() => {
  localStorage.clear()
})

describe('mock 文章仓库列表', () => {
  it('返回全部文章摘要并按更新时间倒序', async () => {
    const { repository } = createRepository()
    const result = await repository.list()

    expect(result.pagination).toEqual({ page: 1, page_size: 20, total: 5, total_pages: 1 })
    expect(result.items).toHaveLength(5)
    expect(result.items[0]?.id).toBe('a1111111-1111-4111-8111-111111111111')
    expect('body_html' in result.items[0]!).toBe(false)
  })

  it('按站点、频道、状态、标签与关键词筛选', async () => {
    const { repository } = createRepository()

    expect((await repository.list({ site_id: DEMO_SITE.id })).items).toHaveLength(5)
    expect((await repository.list({ site_id: 'other-site' })).items).toHaveLength(0)
    expect(
      (await repository.list({ channel_id: DEMO_CHANNELS[1]!.id })).items.every(
        (item) => item.channel_id === DEMO_CHANNELS[1]!.id,
      ),
    ).toBe(true)
    expect((await repository.list({ status: 'pending_review' })).items).toEqual([
      expect.objectContaining({ id: pending.id }),
    ])
    expect((await repository.list({ tag_id: DEMO_TAGS[2]!.id })).items).toEqual([
      expect.objectContaining({ id: published.id }),
    ])
    expect((await repository.list({ q: '区块化' })).items).toHaveLength(1)
    expect((await repository.list({ q: '不存在' })).items).toHaveLength(0)
  })

  it('分页并校验分页参数', async () => {
    const { repository } = createRepository()
    const secondPage = await repository.list({ page: 2, page_size: 2 })

    expect(secondPage.items).toHaveLength(2)
    expect(secondPage.pagination).toEqual({ page: 2, page_size: 2, total: 5, total_pages: 3 })

    await expect(repository.list({ page: 0 })).rejects.toBeInstanceOf(ValidationError)
    await expect(repository.list({ page_size: 101 })).rejects.toBeInstanceOf(ValidationError)
    await expect(repository.list({ q: 'a'.repeat(201) })).rejects.toBeInstanceOf(ValidationError)
  })

  it('按 id 加载文章副本，不存在时返回 undefined', async () => {
    const { repository } = createRepository()
    const loaded = await repository.load(draft.id)

    expect(loaded?.title).toBe(draft.title)
    if (loaded) loaded.title = '本地修改'
    expect((await repository.load(draft.id))?.title).toBe(draft.title)
    expect(await repository.load('missing')).toBeUndefined()
  })
})

describe('mock 文章仓库写入与状态流转', () => {
  it('创建草稿：revision=1、路径由频道推导、正文按白名单清洗', async () => {
    const { repository, referenceStore } = createRepository()
    const created = await repository.create(
      createRequest({
        body_html: '<p>正文</p><script>alert(1)</script>',
      }),
    )

    expect(created).toMatchObject({
      id: '11111111-2222-4333-8444-555555555555',
      site_id: DEMO_SITE.id,
      status: 'draft',
      revision: 1,
      path: '/news/new-post',
      cover_media_id: DEMO_MEDIA[0]!.id,
    })
    expect(created.body_html).toBe('<p>正文</p>')
    expect(created.tags).toEqual([{ id: DEMO_TAGS[0]!.id, name: DEMO_TAGS[0]!.name, slug: DEMO_TAGS[0]!.slug }])
    expect(created.seo.title).toBe('SEO 标题')
    expect(referenceStore.labelsFor(DEMO_MEDIA[0]!.id)).toContain('文章《新文章》封面')
  })

  it('创建时拒绝重复 slug、未知频道、未知标签与空正文', async () => {
    const { repository } = createRepository()

    await expect(repository.create(createRequest({ slug: draft.slug }))).rejects.toBeInstanceOf(ConflictError)
    await expect(
      repository.create(createRequest({ channel_id: '99999999-9999-4999-8999-999999999999' })),
    ).rejects.toBeInstanceOf(ValidationError)
    await expect(repository.create(createRequest({ tag_ids: ['missing-tag'] }))).rejects.toBeInstanceOf(
      ValidationError,
    )
    await expect(repository.create(createRequest({ body_html: '<script>alert(1)</script>' }))).rejects.toBeInstanceOf(
      ValidationError,
    )
  })

  it('更新要求持有当前 revision，冲突返回 409 且不修改数据', async () => {
    const { repository } = createRepository()
    const current = await repository.load(draft.id)
    const request: ArticleUpdateRequest = { revision: (current?.revision ?? 0) + 1, title: '不应写入' }

    await expect(repository.update(draft.id, request)).rejects.toMatchObject({
      status: 409,
      code: 'CONFLICT',
      currentRevision: draft.revision,
    })
    expect((await repository.load(draft.id))?.title).toBe(draft.title)
  })

  it('更新成功后 revision+1、清洗正文并同步封面引用', async () => {
    const { repository, referenceStore } = createRepository()
    const current = await repository.load(draft.id)
    const saved = await repository.update(draft.id, {
      revision: current!.revision,
      title: '更新后的标题',
      body_html: '<p>更新</p><img src="https://cdn.example.com/x.png" onerror="x">',
      cover_media_id: DEMO_MEDIA[1]!.id,
      tag_ids: [DEMO_TAGS[1]!.id],
      seo: { description: '新描述', noindex: true },
    })

    expect(saved.revision).toBe(current!.revision + 1)
    expect(saved.title).toBe('更新后的标题')
    expect(saved.body_html).not.toContain('onerror')
    expect(saved.cover_media_id).toBe(DEMO_MEDIA[1]!.id)
    expect(saved.seo.noindex).toBe(true)
    expect(referenceStore.labelsFor(DEMO_MEDIA[0]!.id)).toEqual([])
    expect(referenceStore.labelsFor(DEMO_MEDIA[1]!.id)).toContain('文章《更新后的标题》封面')
  })

  it('已发布文章编辑后回到草稿；待审文章不可编辑', async () => {
    const { repository } = createRepository()
    const saved = await repository.update(published.id, {
      revision: published.revision,
      title: '发布后修订',
    })
    expect(saved.status).toBe('draft')
    expect(saved.published_at).toBe(published.published_at)

    await expect(
      repository.update(pending.id, { revision: pending.revision, title: '待审修改' }),
    ).rejects.toBeInstanceOf(ConflictError)
  })

  it('更新时拒绝重复 slug 与缺失文章', async () => {
    const { repository } = createRepository()
    const current = await repository.load(draft.id)

    await expect(
      repository.update(draft.id, { revision: current!.revision, slug: pending.slug }),
    ).rejects.toBeInstanceOf(ConflictError)
    await expect(
      repository.update('missing', { revision: 1, title: 'x' }),
    ).rejects.toBeInstanceOf(NotFoundError)
  })

  it('提交审核：草稿→待审并递增 revision；过期 revision 或非草稿状态返回 409', async () => {
    const { repository } = createRepository()
    const submitted = await repository.submitReview(draft.id, draft.revision)

    expect(submitted.status).toBe('pending_review')
    expect(submitted.revision).toBe(draft.revision + 1)

    await expect(repository.submitReview(draft.id, draft.revision)).rejects.toBeInstanceOf(ConflictError)
    await expect(repository.submitReview(pending.id, pending.revision)).rejects.toBeInstanceOf(ConflictError)
    await expect(repository.submitReview('missing', 1)).rejects.toBeInstanceOf(NotFoundError)
  })
})

describe('mock 文章仓库持久化与容错', () => {
  it('写入 localStorage 后新仓库仍能加载', async () => {
    const { repository } = createRepository({
      persist: true,
      storageKey: 'cms.test.articles.persist',
    })
    const created = await repository.create(createRequest())

    const reloaded = createMockArticleRepository(DEMO_ARTICLES, {
      persist: true,
      storageKey: 'cms.test.articles.persist',
      channelPaths: DEMO_CHANNEL_PATHS,
      tags: DEMO_TAGS,
    })
    expect((await reloaded.load(created.id))?.title).toBe('新文章')
  })

  it('缓存不是数组时回退种子并记录格式问题', async () => {
    localStorage.setItem('cms.test.articles.object', '{}')
    const repository = createMockArticleRepository(DEMO_ARTICLES, {
      persist: true,
      storageKey: 'cms.test.articles.object',
    })

    expect(repository.getIssues?.().join('')).toContain('格式不正确')
    expect((await repository.list()).pagination.total).toBe(5)
  })

  it('没有引用表/频道路径时仍可创建，路径退化为 /slug', async () => {
    const repository = createMockArticleRepository([], { persist: false, tags: DEMO_TAGS })
    const created = await repository.create(
      createRequest({ channel_id: DEMO_CHANNELS[0]!.id, slug: 'standalone' }),
    )

    expect(created.path).toBe('/standalone')
    expect(created.cover_media_id).toBe(DEMO_MEDIA[0]!.id)
  })

  it('非浏览器环境跳过 localStorage 读写', async () => {
    vi.stubGlobal('window', undefined)
    const repository = createMockArticleRepository([], { persist: true })

    expect(repository.getIssues?.()).toEqual([])
    expect((await repository.list()).pagination.total).toBe(0)
  })

  it('缓存无法解析或条目损坏时回退种子并记录问题', async () => {
    localStorage.setItem('cms.test.articles.broken', '{not-json')
    const broken = createMockArticleRepository(DEMO_ARTICLES, {
      persist: true,
      storageKey: 'cms.test.articles.broken',
    })
    expect(broken.getIssues?.().join('')).toContain('无法解析')
    expect((await broken.list()).pagination.total).toBe(5)

    localStorage.setItem('cms.test.articles.invalid', JSON.stringify([{ id: 'x' }]))
    const invalid = createMockArticleRepository(DEMO_ARTICLES, {
      persist: true,
      storageKey: 'cms.test.articles.invalid',
    })
    expect(invalid.getIssues?.().join('')).toContain('结构损坏')
  })

  it('reset 恢复种子数据并清空问题', async () => {
    const { repository } = createRepository({
      persist: true,
      storageKey: 'cms.test.articles.reset',
    })
    await repository.create(createRequest({ slug: 'temporary-post' }))
    await repository.reset?.()

    expect((await repository.list()).pagination.total).toBe(5)
    expect(repository.getIssues?.()).toEqual([])
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
})

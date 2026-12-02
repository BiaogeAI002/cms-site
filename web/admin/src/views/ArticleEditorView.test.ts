import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { defineComponent, h } from 'vue'
import { createMemoryHistory, createRouter, RouterView } from 'vue-router'
import { describe, expect, it, vi } from 'vitest'
import type { ArticleDetail, ArticleUpdateRequest } from '../content/article'
import type { ContentCatalogRepository } from '../content/catalog'
import {
  DEMO_ARTICLES,
  DEMO_CHANNEL_PATHS,
  DEMO_CHANNELS,
  DEMO_MEDIA,
  DEMO_MEDIA_REFERENCES,
  DEMO_SITE,
  DEMO_TAGS,
} from '../content/demo-content'
import { ConflictError } from '../content/errors'
import type { MediaRepository } from '../content/mock-media-repository'
import { createMockMediaRepository } from '../content/mock-media-repository'
import { createMediaReferenceStore } from '../content/media-references'
import {
  createMockArticleRepository,
  type ArticleRepository,
  type MockArticleRepositoryOptions,
} from '../content/mock-article-repository'
import ArticleEditorView from './ArticleEditorView.vue'

const draft = DEMO_ARTICLES[0]!
const pending = DEMO_ARTICLES[1]!
const CREATED_ID = 'created-article-id'

const catalog: ContentCatalogRepository = {
  listSites: async () => [DEMO_SITE],
  listChannels: async () => DEMO_CHANNELS,
  listTags: async () => DEMO_TAGS,
}

function createArticleRepository(overrides: MockArticleRepositoryOptions = {}): ArticleRepository {
  return createMockArticleRepository(DEMO_ARTICLES, {
    persist: false,
    siteId: DEMO_SITE.id,
    channelPaths: DEMO_CHANNEL_PATHS,
    tags: DEMO_TAGS,
    idFactory: () => CREATED_ID,
    now: () => new Date('2026-12-01T00:00:00.000Z'),
    ...overrides,
  })
}

function createMediaRepository(): MediaRepository {
  return createMockMediaRepository(DEMO_MEDIA, {
    siteId: DEMO_SITE.id,
    referenceStore: createMediaReferenceStore(DEMO_MEDIA_REFERENCES),
  })
}

interface HarnessOptions {
  articleRepository?: ArticleRepository
  mediaRepository?: MediaRepository
  catalogRepository?: ContentCatalogRepository
}

async function mountEditor(path: string, options: HarnessOptions = {}) {
  const articleRepository = options.articleRepository ?? createArticleRepository()
  const mediaRepository = options.mediaRepository ?? createMediaRepository()
  const catalogRepository = options.catalogRepository ?? catalog
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      {
        path: '/articles',
        name: 'articles',
        component: defineComponent({ render: () => h('div', '文章列表') }),
      },
      {
        path: '/articles/new',
        name: 'article-new',
        component: ArticleEditorView,
        props: () => ({ articleRepository, mediaRepository, catalogRepository }),
      },
      {
        path: '/articles/:articleId/edit',
        name: 'article-editor',
        component: ArticleEditorView,
        props: (route) => ({
          articleId: String(route.params.articleId),
          articleRepository,
          mediaRepository,
          catalogRepository,
        }),
      },
    ],
  })
  await router.push(path)
  await router.isReady()
  const wrapper = mount(defineComponent({ render: () => h(RouterView) }), {
    global: { plugins: [router] },
  })
  await flushPromises()
  return { wrapper, router, articleRepository, mediaRepository }
}

function inputValue(wrapper: VueWrapper, testId: string): string {
  return (wrapper.find(`[data-testid="${testId}"]`).element as HTMLInputElement).value
}

async function fillNewArticle(wrapper: VueWrapper): Promise<void> {
  await wrapper.find('[data-testid="article-title"]').setValue('新文章')
  await wrapper.find('[data-testid="article-slug"]').setValue('new-post')
  await wrapper.find('[data-testid="article-summary"]').setValue('摘要')
  await wrapper.find('[data-testid="fragment-text"]').setValue('正文段落')
}

describe('ArticleEditorView 新建文章', () => {
  it('加载目录并默认选中第一个频道，空表单保存时展示校验错误', async () => {
    const articleRepository = createArticleRepository()
    const create = vi.spyOn(articleRepository, 'create')
    const { wrapper } = await mountEditor('/articles/new', { articleRepository })

    expect(inputValue(wrapper, 'article-channel')).toBe(DEMO_CHANNELS[0]!.id)
    expect(wrapper.find('[data-testid="article-status"]').text()).toBe('草稿')

    await wrapper.find('[data-testid="save-article"]').trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-testid="validation-summary"]').text()).toContain('请修正')
    expect(wrapper.find('[data-testid="error-title"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="error-slug"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="error-body"]').exists()).toBe(true)
    expect(create).not.toHaveBeenCalled()
  })

  it('填写必填/SEO/片段后创建草稿并跳转到编辑路由', async () => {
    const articleRepository = createArticleRepository()
    const create = vi.spyOn(articleRepository, 'create')
    const { wrapper, router } = await mountEditor('/articles/new', { articleRepository })

    await fillNewArticle(wrapper)
    await wrapper.find('[data-testid="seo-title"]').setValue('SEO 标题')
    await wrapper.find('[data-testid="seo-noindex"]').setValue(true)
    await wrapper.find('[data-testid="save-article"]').trigger('click')
    await vi.waitFor(() => {
      expect(create).toHaveBeenCalledTimes(1)
    })

    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        title: '新文章',
        slug: 'new-post',
        channel_id: DEMO_CHANNELS[0]!.id,
        summary: '摘要',
        body_html: '<p>正文段落</p>',
        seo: expect.objectContaining({ title: 'SEO 标题', noindex: true }),
      }),
    )
    await vi.waitFor(() => {
      expect(router.currentRoute.value.path).toBe(`/articles/${CREATED_ID}/edit`)
    })
  })

  it('SEO URL 不合法时阻止创建并展示字段错误', async () => {
    const articleRepository = createArticleRepository()
    const create = vi.spyOn(articleRepository, 'create')
    const { wrapper } = await mountEditor('/articles/new', { articleRepository })

    await fillNewArticle(wrapper)
    await wrapper.find('[data-testid="seo-canonical"]').setValue('javascript:alert(1)')
    await wrapper.find('[data-testid="save-article"]').trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-testid="error-seo-canonical"]').text()).toContain('http(s)')
    expect(create).not.toHaveBeenCalled()
  })
})

describe('ArticleEditorView 加载与状态', () => {
  it('加载已有文章：字段、标签、封面、正文与 revision 均还原', async () => {
    const { wrapper } = await mountEditor(`/articles/${draft.id}/edit`)

    expect(inputValue(wrapper, 'article-title')).toBe(draft.title)
    expect(inputValue(wrapper, 'article-slug')).toBe(draft.slug)
    expect(inputValue(wrapper, 'article-channel')).toBe(draft.channel_id)
    expect((wrapper.find('[data-testid="article-summary"]').element as HTMLTextAreaElement).value).toBe(
      draft.summary,
    )
    expect(wrapper.find('[data-testid="article-status"]').text()).toBe('草稿')
    expect(wrapper.find('[data-testid="article-revision"]').text()).toContain(String(draft.revision))
    expect(wrapper.findAll('[data-testid="fragment-item"]')).toHaveLength(5)
    expect(wrapper.find('[data-testid="selected-cover"]').text()).toContain(DEMO_MEDIA[0]!.filename)
    expect(wrapper.find('[data-testid="unsupported-format-notice"]').exists()).toBe(false)

    const checked = wrapper
      .findAll('[data-testid="tag-option"]')
      .filter((input) => (input.element as HTMLInputElement).checked)
    expect(checked).toHaveLength(draft.tags.length)
  })

  it('待审文章只读：保存禁用、显示锁定提示且不出现提交按钮', async () => {
    const { wrapper } = await mountEditor(`/articles/${pending.id}/edit`)

    expect(wrapper.find('[data-testid="article-status"]').text()).toBe('待审')
    expect(wrapper.find('[data-testid="readonly-notice"]').text()).toContain('内容已锁定')
    expect(wrapper.find('[data-testid="save-article"]').attributes('disabled')).toBeDefined()
    expect(wrapper.find('[data-testid="submit-review"]').exists()).toBe(false)
    expect(wrapper.find('fieldset').attributes('disabled')).toBeDefined()
  })

  it('文章不存在时显示错误与返回列表链接', async () => {
    const repository: ArticleRepository = {
      ...createArticleRepository(),
      load: async () => undefined,
    }
    const { wrapper } = await mountEditor('/articles/missing/edit', { articleRepository: repository })

    expect(wrapper.find('[data-testid="load-error"]').text()).toContain('未找到文章')
  })

  it('频道/标签加载失败时提示，但文章仍可打开', async () => {
    const brokenCatalog: ContentCatalogRepository = {
      listSites: async () => [DEMO_SITE],
      listChannels: async () => {
        throw new Error('频道服务不可用')
      },
      listTags: async () => DEMO_TAGS,
    }
    const { wrapper } = await mountEditor(`/articles/${draft.id}/edit`, {
      catalogRepository: brokenCatalog,
    })

    expect(wrapper.find('[data-testid="catalog-error"]').text()).toContain('频道服务不可用')
    expect(inputValue(wrapper, 'article-title')).toBe(draft.title)
  })

  it('封面详情加载失败时保留媒体 id 并提示重新选择', async () => {
    const mediaRepository: MediaRepository = {
      ...createMediaRepository(),
      get: async () => {
        throw new Error('媒体不存在')
      },
    }
    const { wrapper } = await mountEditor(`/articles/${draft.id}/edit`, { mediaRepository })

    expect(wrapper.find('[data-testid="cover-unresolved"]').text()).toContain(draft.cover_media_id!)
  })

  it('本地缓存问题提示并可重置 mock 数据', async () => {
    let issues = ['本地 mock 文章缓存中有结构损坏的条目，已忽略该文章。']
    const base = createArticleRepository()
    const load = vi.spyOn(base, 'load')
    const repository: ArticleRepository = {
      ...base,
      getIssues: () => issues,
      reset: vi.fn(async () => {
        issues = []
      }),
    }
    const { wrapper } = await mountEditor(`/articles/${draft.id}/edit`, { articleRepository: repository })

    expect(wrapper.find('[data-testid="storage-issues"]').text()).toContain('结构损坏')
    await wrapper.find('[data-testid="reset-storage"]').trigger('click')
    await flushPromises()

    expect(repository.reset).toHaveBeenCalledTimes(1)
    expect(load).toHaveBeenCalledTimes(2)
    expect(wrapper.find('[data-testid="storage-issues"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="save-message"]').text()).toContain('已重置')
  })
})

describe('ArticleEditorView revision CAS 冲突', () => {
  it('409 时展示冲突修订、保留本地修改且不自动重试覆盖', async () => {
    const update = vi.fn(
      async (_id: string, _input: ArticleUpdateRequest): Promise<ArticleDetail> => {
        throw new ConflictError('修订冲突：服务器当前为修订 9，提交的是修订 3', 9)
      },
    )
    const repository: ArticleRepository = { ...createArticleRepository(), update }
    const { wrapper } = await mountEditor(`/articles/${draft.id}/edit`, { articleRepository: repository })

    await wrapper.find('[data-testid="article-title"]').setValue('本地修改')
    await wrapper.find('[data-testid="save-article"]').trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-testid="conflict-notice"]').text()).toContain('服务器当前为修订 9')
    expect(wrapper.find('[data-testid="article-revision"]').text()).toContain(String(draft.revision))
    expect(inputValue(wrapper, 'article-title')).toBe('本地修改')
    expect(update).toHaveBeenLastCalledWith(
      draft.id,
      expect.objectContaining({ revision: draft.revision, title: '本地修改' }),
    )

    await wrapper.find('[data-testid="conflict-dismiss"]').trigger('click')
    expect(wrapper.find('[data-testid="conflict-notice"]').exists()).toBe(false)
    expect(inputValue(wrapper, 'article-title')).toBe('本地修改')

    await wrapper.find('[data-testid="save-article"]').trigger('click')
    await flushPromises()

    expect(update).toHaveBeenCalledTimes(2)
    expect(wrapper.find('[data-testid="conflict-notice"]').exists()).toBe(true)
  })

  it('用户选择加载最新修订后才覆盖本地表单并清除 dirty 状态', async () => {
    const latest: ArticleDetail = {
      ...draft,
      title: '服务器最新标题',
      revision: 9,
      updated_at: '2026-12-01T00:00:00.000Z',
    }
    let loadCount = 0
    const repository: ArticleRepository = {
      ...createArticleRepository(),
      load: vi.fn(async () => {
        loadCount += 1
        return loadCount === 1 ? draft : latest
      }),
      update: vi.fn(async () => {
        throw new ConflictError('修订冲突：服务器当前为修订 9', 9)
      }),
    }
    const { wrapper } = await mountEditor(`/articles/${draft.id}/edit`, { articleRepository: repository })

    await wrapper.find('[data-testid="article-title"]').setValue('本地修改')
    await wrapper.find('[data-testid="save-article"]').trigger('click')
    await flushPromises()
    await wrapper.find('[data-testid="conflict-reload"]').trigger('click')
    await flushPromises()

    expect(inputValue(wrapper, 'article-title')).toBe('服务器最新标题')
    expect(wrapper.find('[data-testid="article-revision"]').text()).toContain('9')
    expect(wrapper.find('[data-testid="dirty-indicator"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="conflict-notice"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="save-message"]').text()).toContain('已加载服务器最新修订')
  })
})

describe('ArticleEditorView 审核提交', () => {
  it('草稿提交审核后状态变为待审、内容锁定且提交按钮消失', async () => {
    const repository = createArticleRepository()
    const submitReview = vi.spyOn(repository, 'submitReview')
    const { wrapper } = await mountEditor(`/articles/${draft.id}/edit`, { articleRepository: repository })

    await wrapper.find('[data-testid="submit-review"]').trigger('click')
    await flushPromises()

    expect(submitReview).toHaveBeenCalledWith(draft.id, draft.revision)
    expect(wrapper.find('[data-testid="article-status"]').text()).toBe('待审')
    expect(wrapper.find('[data-testid="readonly-notice"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="save-article"]').attributes('disabled')).toBeDefined()
    expect(wrapper.find('[data-testid="submit-review"]').exists()).toBe(false)
  })

  it('存在未保存修改时点击提交给出先保存提示，不调用提交接口', async () => {
    const repository = createArticleRepository()
    const submitReview = vi.spyOn(repository, 'submitReview')
    const { wrapper } = await mountEditor(`/articles/${draft.id}/edit`, { articleRepository: repository })

    await wrapper.find('[data-testid="article-title"]').setValue('未保存的标题')
    await wrapper.find('[data-testid="submit-review"]').trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-testid="save-error"]').text()).toContain('请先保存草稿')
    expect(submitReview).not.toHaveBeenCalled()
  })

  it('已下线内容只读但可重新提交审核', async () => {
    const offline = DEMO_ARTICLES[3]!
    const repository = createArticleRepository()
    const submitReview = vi.spyOn(repository, 'submitReview')
    const { wrapper } = await mountEditor(`/articles/${offline.id}/edit`, { articleRepository: repository })

    expect(wrapper.find('[data-testid="readonly-notice"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="submit-review"]').exists()).toBe(true)

    await wrapper.find('[data-testid="submit-review"]').trigger('click')
    await flushPromises()

    expect(submitReview).toHaveBeenCalledWith(offline.id, offline.revision)
    expect(wrapper.find('[data-testid="article-status"]').text()).toBe('待审')
  })
})

describe('ArticleEditorView 富文本片段', () => {
  it('增删、排序与切换小标题级别会更新片段列表', async () => {
    const { wrapper } = await mountEditor(`/articles/${draft.id}/edit`)
    expect(wrapper.findAll('[data-testid="fragment-item"]')).toHaveLength(5)

    await wrapper.find('[data-testid="add-fragment"]').trigger('click')
    expect(wrapper.findAll('[data-testid="fragment-item"]')).toHaveLength(6)

    const addedText = wrapper.findAll('[data-testid="fragment-text"]')[5]!
    await addedText.setValue('新增段落')
    expect((wrapper.findAll('[data-testid="fragment-text"]')[5]!.element as HTMLTextAreaElement).value).toBe(
      '新增段落',
    )

    await wrapper.find('[data-testid="fragment-kind"]').setValue('heading')
    await wrapper.find('[data-testid="add-fragment"]').trigger('click')
    expect(wrapper.findAll('[data-testid="fragment-item"]')).toHaveLength(7)

    const last = wrapper.findAll('[data-testid="fragment-item"]')[6]!
    const level = last.find('[data-testid="fragment-level"]')
    await level.setValue('3')
    expect((level.element as HTMLSelectElement).value).toBe('3')

    await last.find('[data-testid="fragment-up"]').trigger('click')
    await wrapper.findAll('[data-testid="fragment-remove"]')[6]!.trigger('click')
    expect(wrapper.findAll('[data-testid="fragment-item"]')).toHaveLength(6)

    while (wrapper.findAll('[data-testid="fragment-item"]').length > 0) {
      await wrapper.findAll('[data-testid="fragment-remove"]')[0]!.trigger('click')
    }
    expect(wrapper.find('[data-testid="fragment-empty"]').exists()).toBe(true)
  })
})

describe('ArticleEditorView 封面前端交互', () => {
  it('可从媒体库选择封面，保存时提交 cover_media_id，也可移除封面', async () => {
    const repository = createArticleRepository()
    const update = vi.spyOn(repository, 'update')
    const { wrapper } = await mountEditor(`/articles/${draft.id}/edit`, { articleRepository: repository })

    await wrapper.find('[data-testid="choose-cover"]').trigger('click')
    await flushPromises()

    const options = wrapper.findAll('[data-testid="media-picker-select"]')
    expect(options).toHaveLength(3)
    await options[1]!.trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-testid="selected-cover"]').text()).toContain(DEMO_MEDIA[1]!.filename)
    await wrapper.find('[data-testid="save-article"]').trigger('click')
    await flushPromises()

    expect(update).toHaveBeenLastCalledWith(
      draft.id,
      expect.objectContaining({ cover_media_id: DEMO_MEDIA[1]!.id, revision: draft.revision }),
    )

    await wrapper.find('[data-testid="remove-cover"]').trigger('click')
    expect(wrapper.find('[data-testid="selected-cover"]').exists()).toBe(false)
    await wrapper.find('[data-testid="save-article"]').trigger('click')
    await flushPromises()

    expect(update).toHaveBeenLastCalledWith(
      draft.id,
      expect.objectContaining({ cover_media_id: null, revision: draft.revision + 1 }),
    )
  })
})

async function forceValue(wrapper: VueWrapper, testId: string, value: string): Promise<void> {
  const field = wrapper.find(`[data-testid="${testId}"]`)
  ;(field.element as HTMLInputElement | HTMLTextAreaElement).value = value
  await field.trigger('input')
}

describe('ArticleEditorView 表单细节与错误分支', () => {
  it('填写全部 SEO 字段并保存，请求包含完整 seo 对象', async () => {
    const repository = createArticleRepository()
    const create = vi.spyOn(repository, 'create')
    const { wrapper } = await mountEditor('/articles/new', { articleRepository: repository })

    await fillNewArticle(wrapper)
    await wrapper.find('[data-testid="seo-title"]').setValue('Meta 标题')
    await wrapper.find('[data-testid="seo-description"]').setValue('Meta 描述')
    await wrapper.find('[data-testid="seo-canonical"]').setValue('https://example.com/article')
    await wrapper.find('[data-testid="seo-og-title"]').setValue('OG 标题')
    await wrapper.find('[data-testid="seo-og-description"]').setValue('OG 描述')
    await wrapper.find('[data-testid="seo-og-image"]').setValue('https://cdn.example.com/og.png')
    await wrapper.find('[data-testid="seo-noindex"]').setValue(true)
    await wrapper.find('[data-testid="save-article"]').trigger('click')
    await flushPromises()

    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        seo: {
          title: 'Meta 标题',
          description: 'Meta 描述',
          canonical_url: 'https://example.com/article',
          og_title: 'OG 标题',
          og_description: 'OG 描述',
          og_image_url: 'https://cdn.example.com/og.png',
          noindex: true,
        },
      }),
    )
  })

  it('超长摘要与全部 SEO 字段越界时展示对应字段错误', async () => {
    const repository = createArticleRepository()
    const create = vi.spyOn(repository, 'create')
    const { wrapper } = await mountEditor('/articles/new', { articleRepository: repository })

    await fillNewArticle(wrapper)
    await forceValue(wrapper, 'article-summary', 's'.repeat(501))
    await forceValue(wrapper, 'seo-title', 't'.repeat(71))
    await forceValue(wrapper, 'seo-description', 'd'.repeat(301))
    await forceValue(wrapper, 'seo-canonical', 'javascript:alert(1)')
    await forceValue(wrapper, 'seo-og-title', 'o'.repeat(71))
    await forceValue(wrapper, 'seo-og-description', 'g'.repeat(301))
    await forceValue(wrapper, 'seo-og-image', 'data:image/png;base64,x')
    await wrapper.find('[data-testid="save-article"]').trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-testid="error-summary"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="error-seo-title"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="error-seo-description"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="error-seo-canonical"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="error-seo-og-title"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="error-seo-og-description"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="error-seo-og-image"]').exists()).toBe(true)
    expect(create).not.toHaveBeenCalled()
  })

  it('没有可用频道时提示选择频道，并展示暂无标签', async () => {
    const emptyCatalog: ContentCatalogRepository = {
      listSites: async () => [DEMO_SITE],
      listChannels: async () => [],
      listTags: async () => [],
    }
    const { wrapper } = await mountEditor('/articles/new', { catalogRepository: emptyCatalog })

    await fillNewArticle(wrapper)
    await wrapper.find('[data-testid="save-article"]').trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-testid="error-channel"]').exists()).toBe(true)
    expect(wrapper.text()).toContain('暂无标签')
  })

  it('超过 30 个标签时阻止保存，复选切换同步表单状态', async () => {
    const manyTags = Array.from({ length: 31 }, (_, index) => ({
      id: `tag-${index}`,
      name: `标签${index}`,
      slug: `tag-${index}`,
      created_at: '2026-11-01T00:00:00.000Z',
      revision: 1,
    }))
    const catalogWithTags: ContentCatalogRepository = {
      listSites: async () => [DEMO_SITE],
      listChannels: async () => DEMO_CHANNELS,
      listTags: async () => manyTags,
    }
    const repository = createArticleRepository()
    const create = vi.spyOn(repository, 'create')
    const { wrapper } = await mountEditor('/articles/new', {
      articleRepository: repository,
      catalogRepository: catalogWithTags,
    })

    await fillNewArticle(wrapper)
    const checkboxes = wrapper.findAll('[data-testid="tag-option"]')
    await checkboxes[0]!.setValue(true)
    await checkboxes[0]!.setValue(false)
    await checkboxes[0]!.setValue(true)
    for (const checkbox of checkboxes.slice(1)) await checkbox.setValue(true)

    await wrapper.find('[data-testid="save-article"]').trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-testid="error-tags"]').text()).toContain('30')
    expect(create).not.toHaveBeenCalled()
  })

  it('保存非冲突错误显示错误信息', async () => {
    const repository: ArticleRepository = {
      ...createArticleRepository(),
      update: async () => {
        throw new Error('磁盘已满')
      },
    }
    const { wrapper } = await mountEditor(`/articles/${draft.id}/edit`, { articleRepository: repository })

    await wrapper.find('[data-testid="article-title"]').setValue('新标题')
    await wrapper.find('[data-testid="save-article"]').trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-testid="save-error"]').text()).toContain('磁盘已满')
  })

  it('加载失败与重置失败均有明确提示', async () => {
    const brokenLoad: ArticleRepository = {
      ...createArticleRepository(),
      load: async () => {
        throw new Error('文章服务不可用')
      },
    }
    const loadWrapper = await mountEditor(`/articles/${draft.id}/edit`, {
      articleRepository: brokenLoad,
    })
    expect(loadWrapper.wrapper.find('[data-testid="load-error"]').text()).toContain('文章服务不可用')

    const resetRepository: ArticleRepository = {
      ...createArticleRepository(),
      getIssues: () => ['缓存损坏'],
      reset: async () => {
        throw new Error('重置被拒绝')
      },
    }
    const resetWrapper = await mountEditor(`/articles/${draft.id}/edit`, {
      articleRepository: resetRepository,
    })
    await resetWrapper.wrapper.find('[data-testid="reset-storage"]').trigger('click')
    await flushPromises()

    expect(resetWrapper.wrapper.find('[data-testid="save-error"]').text()).toContain('重置被拒绝')
  })

  it('提交审核冲突与普通失败分别展示冲突面板和错误信息', async () => {
    const conflictRepository: ArticleRepository = {
      ...createArticleRepository(),
      submitReview: async () => {
        throw new ConflictError('提交冲突：修订已变化', 8)
      },
    }
    const conflictWrapper = await mountEditor(`/articles/${draft.id}/edit`, {
      articleRepository: conflictRepository,
    })
    await conflictWrapper.wrapper.find('[data-testid="submit-review"]').trigger('click')
    await flushPromises()
    expect(conflictWrapper.wrapper.find('[data-testid="conflict-notice"]').text()).toContain('修订已变化')

    const brokenRepository: ArticleRepository = {
      ...createArticleRepository(),
      submitReview: async () => {
        throw new Error('审核服务不可用')
      },
    }
    const brokenWrapper = await mountEditor(`/articles/${draft.id}/edit`, {
      articleRepository: brokenRepository,
    })
    await brokenWrapper.wrapper.find('[data-testid="submit-review"]').trigger('click')
    await flushPromises()
    expect(brokenWrapper.wrapper.find('[data-testid="save-error"]').text()).toContain('审核服务不可用')
  })
})

const LEGACY_BODY_HTML =
  '<p>段落 <strong>加粗</strong></p>' +
  '<img src="https://cdn.example.com/x.png" alt="图">' +
  '<table><tr><td>表</td></tr></table>'

describe('ArticleEditorView 不支持格式保护', () => {
  function legacyRepository(): ArticleRepository {
    const base = createArticleRepository()
    return {
      ...base,
      load: async () => ({ ...draft, body_html: LEGACY_BODY_HTML }),
    }
  }

  it('加载含图片/表格/内联格式的文章时显示可见警告，未确认前拒绝保存', async () => {
    const repository = legacyRepository()
    const update = vi.spyOn(repository, 'update')
    const { wrapper } = await mountEditor(`/articles/${draft.id}/edit`, { articleRepository: repository })

    const notice = wrapper.find('[data-testid="unsupported-format-notice"]')
    expect(notice.exists()).toBe(true)
    expect(notice.text()).toContain('此内容包含暂不支持的格式，保存将丢失')
    expect(notice.text()).toContain('strong')
    expect(notice.text()).toContain('img')
    expect(notice.text()).toContain('table')

    await wrapper.find('[data-testid="save-article"]').trigger('click')
    await flushPromises()

    expect(update).not.toHaveBeenCalled()
    expect(wrapper.find('[data-testid="format-loss-error"]').text()).toContain('保存已取消')
  })

  it('用户明确确认后才允许保存，并显示将发生的降级结果', async () => {
    const repository = legacyRepository()
    const update = vi.spyOn(repository, 'update')
    const { wrapper } = await mountEditor(`/articles/${draft.id}/edit`, { articleRepository: repository })

    await wrapper.find('[data-testid="acknowledge-format-loss"]').trigger('click')
    expect(wrapper.find('[data-testid="format-loss-acknowledged"]').text()).toContain('已确认')

    await wrapper.find('[data-testid="save-article"]').trigger('click')
    await flushPromises()

    expect(update).toHaveBeenCalledTimes(1)
    expect(update).toHaveBeenLastCalledWith(
      draft.id,
      expect.objectContaining({
        revision: draft.revision,
        body_html: '<p>段落 加粗</p><p>表</p>',
      }),
    )
    expect(wrapper.find('[data-testid="unsupported-format-notice"]').exists()).toBe(false)
  })

  it('取消时返回文章列表，不保存降级内容', async () => {
    const repository = legacyRepository()
    const update = vi.spyOn(repository, 'update')
    const { wrapper, router } = await mountEditor(`/articles/${draft.id}/edit`, {
      articleRepository: repository,
    })

    await wrapper.find('[data-testid="cancel-format-loss"]').trigger('click')
    await flushPromises()

    expect(update).not.toHaveBeenCalled()
    expect(router.currentRoute.value.path).toBe('/articles')
  })
})

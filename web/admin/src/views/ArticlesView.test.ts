import { flushPromises, mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import {
  DEMO_ARTICLES,
  DEMO_CHANNEL_PATHS,
  DEMO_CHANNELS,
  DEMO_SITE,
  DEMO_TAGS,
} from '../content/demo-content'
import { toArticleSummary, type ArticleList, type ArticleSummary } from '../content/article'
import type { ContentCatalogRepository } from '../content/catalog'
import { createMockArticleRepository, type ArticleRepository } from '../content/mock-article-repository'
import ArticlesView from './ArticlesView.vue'

const catalog: ContentCatalogRepository = {
  listSites: async () => [DEMO_SITE],
  listChannels: async () => DEMO_CHANNELS,
  listTags: async () => DEMO_TAGS,
}

function createRepository(): ArticleRepository {
  return createMockArticleRepository(DEMO_ARTICLES, {
    persist: false,
    siteId: DEMO_SITE.id,
    channelPaths: DEMO_CHANNEL_PATHS,
    tags: DEMO_TAGS,
  })
}

function summary(): ArticleSummary {
  return toArticleSummary(DEMO_ARTICLES[0]!)
}

function paginated(page = 1, pageSize = 20): ArticleList {
  return {
    items: [summary()],
    pagination: { page, page_size: pageSize, total: 45, total_pages: 3 },
  }
}

function mountView(
  repository: ArticleRepository = createRepository(),
  catalogRepository: ContentCatalogRepository = catalog,
) {
  return mount(ArticlesView, {
    props: { articleRepository: repository, catalogRepository },
    global: { stubs: { RouterLink: true } },
  })
}

describe('ArticlesView', () => {
  it('加载站点/频道并展示文章表格与分页信息', async () => {
    const wrapper = mountView()
    await flushPromises()

    expect(wrapper.findAll('[data-testid="article-row"]')).toHaveLength(5)
    expect(wrapper.find('[data-testid="article-table"]').text()).toContain('区块化内容运营的五个实践')
    expect(wrapper.find('[data-testid="article-table"]').text()).toContain('公司动态')
    expect(wrapper.find('[data-testid="page-info"]').text()).toContain('共 5 篇')
    expect(wrapper.findAll('[data-testid="edit-article"]')).toHaveLength(5)
  })

  it('频道筛选重置到第一页并按 channel_id 查询', async () => {
    const repository = createRepository()
    const list = vi.spyOn(repository, 'list')
    const wrapper = mountView(repository)
    await flushPromises()

    await wrapper.find('[data-testid="filter-channel"]').setValue(DEMO_CHANNELS[1]!.id)
    await flushPromises()

    expect(list).toHaveBeenLastCalledWith(
      expect.objectContaining({ channel_id: DEMO_CHANNELS[1]!.id, page: 1 }),
    )
    expect(wrapper.findAll('[data-testid="article-row"]')).toHaveLength(2)
  })

  it('状态筛选按 status 查询并展示对应状态文案', async () => {
    const repository = createRepository()
    const list = vi.spyOn(repository, 'list')
    const wrapper = mountView(repository)
    await flushPromises()

    await wrapper.find('[data-testid="filter-status"]').setValue('pending_review')
    await flushPromises()

    expect(list).toHaveBeenLastCalledWith(
      expect.objectContaining({ status: 'pending_review', page: 1 }),
    )
    expect(wrapper.findAll('[data-testid="article-row"]')).toHaveLength(1)
    expect(wrapper.find('[data-testid="article-table"]').text()).toContain('待审')
  })

  it('站点筛选通过 mock 扩展 site_id 传给仓库', async () => {
    const repository = createRepository()
    const list = vi.spyOn(repository, 'list')
    const wrapper = mountView(repository)
    await flushPromises()

    await wrapper.find('[data-testid="filter-site"]').setValue(DEMO_SITE.id)
    await flushPromises()

    expect(list).toHaveBeenLastCalledWith(
      expect.objectContaining({ site_id: DEMO_SITE.id, page: 1 }),
    )
    expect(wrapper.findAll('[data-testid="article-row"]')).toHaveLength(5)
  })

  it('修改每页条数重置到第一页', async () => {
    const repository = createRepository()
    const list = vi.spyOn(repository, 'list')
    const wrapper = mountView(repository)
    await flushPromises()

    await wrapper.find('[data-testid="page-size"]').setValue('10')
    await flushPromises()

    expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ page: 1, page_size: 10 }))
  })

  it('上一页/下一页按契约页码翻页', async () => {
    const list = vi.fn(async (query?: { page?: number }) => paginated(query?.page ?? 1))
    const repository = {
      list,
      load: async () => undefined,
      create: async () => summary() as never,
      update: async () => summary() as never,
      submitReview: async () => summary() as never,
    } satisfies ArticleRepository
    const wrapper = mountView(repository)
    await flushPromises()

    expect(wrapper.find('[data-testid="prev-page"]').attributes('disabled')).toBeDefined()
    expect(wrapper.find('[data-testid="next-page"]').attributes('disabled')).toBeUndefined()

    await wrapper.find('[data-testid="next-page"]').trigger('click')
    await flushPromises()

    expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ page: 2 }))
    expect(wrapper.find('[data-testid="page-info"]').text()).toContain('第 2 / 3 页')
    expect(wrapper.find('[data-testid="prev-page"]').attributes('disabled')).toBeUndefined()
  })

  it('空列表显示空状态', async () => {
    const repository = {
      list: async () => ({
        items: [],
        pagination: { page: 1, page_size: 20, total: 0, total_pages: 0 },
      }),
      load: async () => undefined,
      create: async () => summary() as never,
      update: async () => summary() as never,
      submitReview: async () => summary() as never,
    } satisfies ArticleRepository
    const wrapper = mountView(repository)
    await flushPromises()

    expect(wrapper.find('[data-testid="empty-list"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="article-table"]').exists()).toBe(false)
  })

  it('列表失败显示错误，重试后恢复', async () => {
    const list = vi
      .fn()
      .mockRejectedValueOnce(new Error('网络错误'))
      .mockResolvedValueOnce({
        items: [summary()],
        pagination: { page: 1, page_size: 20, total: 1, total_pages: 1 },
      })
    const repository = {
      list,
      load: async () => undefined,
      create: async () => summary() as never,
      update: async () => summary() as never,
      submitReview: async () => summary() as never,
    } satisfies ArticleRepository
    const wrapper = mountView(repository)
    await flushPromises()

    expect(wrapper.find('[data-testid="list-error"]').text()).toContain('网络错误')
    await wrapper.find('[data-testid="retry-list"]').trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-testid="article-table"]').exists()).toBe(true)
    expect(wrapper.findAll('[data-testid="article-row"]')).toHaveLength(1)
  })

  it('站点/频道目录加载失败时仍能显示文章列表', async () => {
    const brokenCatalog: ContentCatalogRepository = {
      listSites: async () => {
        throw new Error('目录不可用')
      },
      listChannels: async () => DEMO_CHANNELS,
      listTags: async () => DEMO_TAGS,
    }
    const wrapper = mountView(createRepository(), brokenCatalog)
    await flushPromises()

    expect(wrapper.find('[data-testid="catalog-error"]').text()).toContain('目录不可用')
    expect(wrapper.findAll('[data-testid="article-row"]')).toHaveLength(5)
  })
})

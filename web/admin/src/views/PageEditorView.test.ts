import { flushPromises, mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import type { BlockDataRequest, BlockDataResolver, BlockInstance } from '@cms/blocks'
import PageEditorView from './PageEditorView.vue'
import { createDemoPageDocument, DEMO_PAGE_ID } from '../editor/mock-page-repository'
import type { PageDocument, PageDocumentRepository } from '../editor/page-document'

function createRepository(): PageDocumentRepository {
  const document = createDemoPageDocument()
  return {
    load: vi.fn(async (id: string) => (id === DEMO_PAGE_ID ? document : undefined)),
    save: vi.fn(async (next: PageDocument) => ({ ...next, revision: next.revision + 1 })),
  }
}

const resolver: BlockDataResolver = {
  resolveBatch: vi.fn(async (requests: readonly BlockDataRequest[]) =>
    Object.fromEntries(requests.map((request) => [request.blockId, { items: [{ title: '动态条目' }] }])),
  ),
}

function mountEditor(repository: PageDocumentRepository = createRepository()) {
  return mount(PageEditorView, {
    props: { pageId: DEMO_PAGE_ID, repository, resolver },
    global: { stubs: { RouterLink: true } },
  })
}

describe('PageEditorView', () => {
  it('加载页面后展示区块列表、配置面板与预览数据', async () => {
    // Arrange / Act
    const wrapper = mountEditor()
    await flushPromises()

    // Assert
    expect(wrapper.findAll('[data-testid="block-list-item"]')).toHaveLength(6)
    expect(wrapper.find('[data-testid="page-preview"]').text()).toContain('最新动态')
    expect(wrapper.find('[data-testid="page-preview"]').text()).toContain('动态条目')
    expect(wrapper.find('[data-testid="save-page"]').attributes('disabled')).toBeUndefined()
  })

  it('添加区块后列表与预览同步更新，保存调用仓库', async () => {
    // Arrange
    const repository = createRepository()
    const wrapper = mountEditor(repository)
    await flushPromises()

    // Act
    await wrapper.find('[data-testid="add-block"]').trigger('click')
    await flushPromises()

    // Assert
    expect(wrapper.findAll('[data-testid="block-list-item"]')).toHaveLength(7)

    // Act
    await wrapper.find('[data-testid="save-page"]').trigger('click')
    await flushPromises()

    // Assert
    expect(repository.save).toHaveBeenCalledTimes(1)
    expect(wrapper.find('[data-testid="save-message"]').text()).toContain('已保存到本地 mock')
  })

  it('未知区块在预览中显示可见占位，并阻止保存', async () => {
    // Arrange
    const document = createDemoPageDocument()
    const unknownBlock: BlockInstance = {
      id: 'unknown-block',
      type: 'carousel',
      schema_version: '9.9',
      config: {},
      slots: {},
    }
    const repository: PageDocumentRepository = {
      load: async () => ({ ...document, blocks: [unknownBlock] }),
      save: vi.fn(async (next) => next),
    }

    // Act
    const wrapper = mountEditor(repository)
    await flushPromises()

    // Assert
    expect(wrapper.find('[data-testid="unknown-block"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="save-page"]').attributes('disabled')).toBeDefined()
  })

  it('页面不存在时给出明确提示', async () => {
    const repository: PageDocumentRepository = {
      load: async () => undefined,
      save: async (next) => next,
    }
    const wrapper = mountEditor(repository)
    await flushPromises()

    expect(wrapper.find('[data-testid="load-error"]').text()).toContain('未找到页面')
  })
})

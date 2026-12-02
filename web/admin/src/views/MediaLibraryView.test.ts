import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DEMO_MEDIA, DEMO_MEDIA_REFERENCES } from '../content/demo-content'
import { MediaReferencedError, UnsupportedMediaTypeError } from '../content/errors'
import type { MediaList } from '../content/media'
import { createMockMediaRepository, type MediaRepository } from '../content/mock-media-repository'
import { createMediaReferenceStore } from '../content/media-references'
import MediaLibraryView from './MediaLibraryView.vue'

const PNG_BYTES = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
])
const HTML_BYTES = new TextEncoder().encode('<html>not a real image</html>')

function createRepository(overrides: { maxBytes?: number } = {}): MediaRepository {
  return createMockMediaRepository(DEMO_MEDIA, {
    siteId: 'site-main',
    referenceStore: createMediaReferenceStore(DEMO_MEDIA_REFERENCES),
    idFactory: () => 'uploaded-media-id',
    now: () => new Date('2026-12-01T00:00:00.000Z'),
    urlForUpload: (_file, id) => `https://cdn.example.com/${id}`,
    ...overrides,
  })
}

function mountView(repository: MediaRepository = createRepository()) {
  return mount(MediaLibraryView, { props: { mediaRepository: repository } })
}

async function chooseFile(wrapper: VueWrapper, file: File): Promise<void> {
  const input = wrapper.find('[data-testid="upload-file"]')
  Object.defineProperty(input.element, 'files', { value: [file], configurable: true })
  await input.trigger('change')
  await flushPromises()
}

afterEach(() => {
  Reflect.deleteProperty(navigator, 'clipboard')
  vi.restoreAllMocks()
})

describe('MediaLibraryView 列表与引用', () => {
  it('展示媒体卡片，被引用的媒体标注来源并禁用删除', async () => {
    const wrapper = mountView()
    await flushPromises()

    const items = wrapper.findAll('[data-testid="media-item"]')
    expect(items).toHaveLength(4)
    expect(items[0]!.find('[data-testid="media-reference"]').text()).toContain(
      '文章《区块化内容运营的五个实践》封面',
    )
    expect(items[0]!.find('[data-testid="delete-media"]').attributes('disabled')).toBeDefined()
    expect(items[3]!.find('[data-testid="delete-media"]').attributes('disabled')).toBeUndefined()
    expect(wrapper.find('[data-testid="page-info"]').text()).toContain('共 4 个媒体')
  })

  it('搜索与类型筛选按契约参数查询并重置页码', async () => {
    const repository = createRepository()
    const list = vi.spyOn(repository, 'list')
    const wrapper = mountView(repository)
    await flushPromises()

    await wrapper.find('[data-testid="media-search"]').setValue('brand')
    await wrapper.find('form[role="search"]').trigger('submit')
    await flushPromises()

    expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ q: 'brand', page: 1 }))
    expect(wrapper.findAll('[data-testid="media-item"]')).toHaveLength(1)

    await wrapper.find('[data-testid="media-kind"]').setValue('document')
    await flushPromises()

    expect(list).toHaveBeenLastCalledWith(
      expect.objectContaining({ kind: 'document', page: 1 }),
    )
    expect(wrapper.findAll('[data-testid="media-item"]')).toHaveLength(1)

    await wrapper.find('[data-testid="media-search"]').setValue('')
    await wrapper.find('[data-testid="media-kind"]').setValue('all')
    await flushPromises()

    expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ kind: undefined, page: 1 }))
    expect(wrapper.findAll('[data-testid="media-item"]')).toHaveLength(4)
  })

  it('未选择文件时不触发上传预检', async () => {
    const wrapper = mountView()
    await flushPromises()

    const input = wrapper.find('[data-testid="upload-file"]')
    Object.defineProperty(input.element, 'files', { value: [], configurable: true })
    await input.trigger('change')
    await flushPromises()

    expect(wrapper.find('[data-testid="upload-button"]').attributes('disabled')).toBeDefined()
    expect(wrapper.find('[data-testid="upload-error"]').exists()).toBe(false)
  })

  it('分页按钮使用契约 page 参数', async () => {
    const list = vi.fn(async (query?: { page?: number }) => ({
      items: [DEMO_MEDIA[0]!],
      pagination: { page: query?.page ?? 1, page_size: 20, total: 45, total_pages: 3 },
    }))
    const repository: MediaRepository = {
      list,
      get: async () => undefined,
      upload: async () => DEMO_MEDIA[0]!,
      delete: async () => undefined,
      references: () => [],
    }
    const wrapper = mountView(repository)
    await flushPromises()

    expect(wrapper.find('[data-testid="prev-page"]').attributes('disabled')).toBeDefined()
    await wrapper.find('[data-testid="next-page"]').trigger('click')
    await flushPromises()

    expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ page: 2 }))
    expect(wrapper.find('[data-testid="page-info"]').text()).toContain('第 2 / 3 页')

    await wrapper.find('[data-testid="prev-page"]').trigger('click')
    await flushPromises()

    expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ page: 1 }))
  })

  it('删除确认取消时不调用仓库', async () => {
    const repository = createRepository()
    const remove = vi.spyOn(repository, 'delete')
    vi.spyOn(window, 'confirm').mockReturnValue(false)
    const wrapper = mountView(repository)
    await flushPromises()

    await wrapper.findAll('[data-testid="delete-media"]')[3]!.trigger('click')
    await flushPromises()

    expect(remove).not.toHaveBeenCalled()
    expect(wrapper.findAll('[data-testid="media-item"]')).toHaveLength(4)
  })

  it('删除请求失败时展示仓库错误', async () => {
    const repository: MediaRepository = {
      list: async () => ({
        items: [DEMO_MEDIA[3]!],
        pagination: { page: 1, page_size: 20, total: 1, total_pages: 1 },
      }),
      get: async () => undefined,
      upload: async () => DEMO_MEDIA[3]!,
      delete: async () => {
        throw new Error('存储服务不可用')
      },
      references: () => [],
    }
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    const wrapper = mountView(repository)
    await flushPromises()

    await wrapper.find('[data-testid="delete-media"]').trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-testid="delete-error"]').text()).toContain('存储服务不可用')
  })

  it('复制 URL 调用剪贴板并提示成功', async () => {
    const writeText = vi.fn(async () => undefined)
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    const wrapper = mountView()
    await flushPromises()

    await wrapper.findAll('[data-testid="copy-url"]')[0]!.trigger('click')
    await flushPromises()

    expect(writeText).toHaveBeenCalledWith(DEMO_MEDIA[0]!.url)
    expect(wrapper.find('[data-testid="copy-message"]').exists()).toBe(true)
  })

  it('复制失败显示错误提示', async () => {
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: vi.fn(async () => Promise.reject(new Error('not allowed'))) },
      configurable: true,
    })
    const wrapper = mountView()
    await flushPromises()

    await wrapper.findAll('[data-testid="copy-url"]')[0]!.trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-testid="copy-error"]').text()).toContain('not allowed')
  })

  it('未被引用的媒体确认后删除并刷新列表', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    const wrapper = mountView()
    await flushPromises()

    await wrapper.findAll('[data-testid="delete-media"]')[3]!.trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-testid="delete-message"]').text()).toContain('已删除')
    expect(wrapper.findAll('[data-testid="media-item"]')).toHaveLength(3)
  })

  it('引用检查与删除之间的竞态返回 409 时展示错误', async () => {
    const repository: MediaRepository = {
      list: async () => ({
        items: [DEMO_MEDIA[3]!],
        pagination: { page: 1, page_size: 20, total: 1, total_pages: 1 },
      }),
      get: async () => undefined,
      upload: async () => DEMO_MEDIA[3]!,
      delete: async () => {
        throw new MediaReferencedError(['文章《刚引用》封面'])
      },
      references: () => [],
    }
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    const wrapper = mountView(repository)
    await flushPromises()

    await wrapper.find('[data-testid="delete-media"]').trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-testid="delete-error"]').text()).toContain('文章《刚引用》封面')
  })
})

describe('MediaLibraryView 上传预检', () => {
  it('拒绝文件头非法的伪装图片，不调用上传仓库', async () => {
    const repository = createRepository()
    const upload = vi.spyOn(repository, 'upload')
    const wrapper = mountView(repository)
    await flushPromises()

    await chooseFile(wrapper, new File([HTML_BYTES], 'evil.png', { type: 'image/png' }))

    expect(wrapper.find('[data-testid="upload-error"]').text()).toContain('文件头不是允许的类型')
    expect(wrapper.find('[data-testid="upload-button"]').attributes('disabled')).toBeDefined()
    expect(upload).not.toHaveBeenCalled()
  })

  it('声明类型与文件头不一致时提示实际类型', async () => {
    const wrapper = mountView()
    await flushPromises()

    await chooseFile(wrapper, new File([PNG_BYTES], 'cover.png', { type: 'text/html' }))

    expect(wrapper.find('[data-testid="upload-warning"]').text()).toContain('实际文件头为 image/png')
    expect(wrapper.find('[data-testid="detected-type"]').text()).toContain('image/png')
  })

  it('合法图片上传成功、携带替代文本并刷新列表', async () => {
    const repository = createRepository()
    const upload = vi.spyOn(repository, 'upload')
    const wrapper = mountView(repository)
    await flushPromises()

    await chooseFile(wrapper, new File([PNG_BYTES], 'cover.png', { type: 'image/png' }))
    await wrapper.find('[data-testid="upload-alt"]').setValue('新封面')
    await wrapper.find('[data-testid="upload-button"]').trigger('click')
    await flushPromises()

    expect(upload).toHaveBeenCalledWith(
      expect.objectContaining({ altText: '新封面', file: expect.any(File) }),
    )
    await vi.waitFor(() => {
      expect(wrapper.find('[data-testid="upload-message"]').text()).toContain('已上传 cover.png')
    })
    expect(wrapper.findAll('[data-testid="media-item"]')).toHaveLength(5)
  })

  it('仓库层复验拒绝时展示服务端错误', async () => {
    const repository: MediaRepository = {
      list: async () => ({
        items: [],
        pagination: { page: 1, page_size: 20, total: 0, total_pages: 0 },
      }),
      get: async () => undefined,
      upload: async () => {
        throw new UnsupportedMediaTypeError('文件头不是允许的类型')
      },
      delete: async () => undefined,
      references: () => [],
    }
    const wrapper = mountView(repository)
    await flushPromises()

    await chooseFile(wrapper, new File([PNG_BYTES], 'cover.png', { type: 'image/png' }))
    await wrapper.find('[data-testid="upload-button"]').trigger('click')
    await vi.waitFor(() => {
      expect(wrapper.find('[data-testid="upload-error"]').text()).toContain('文件头不是允许的类型')
    })
  })
})

describe('MediaLibraryView 状态', () => {
  it('空列表显示空状态', async () => {
    const repository: MediaRepository = {
      list: async () => emptyList(),
      get: async () => undefined,
      upload: async () => DEMO_MEDIA[0]!,
      delete: async () => undefined,
      references: () => [],
    }
    const wrapper = mountView(repository)
    await flushPromises()

    expect(wrapper.find('[data-testid="empty-list"]').exists()).toBe(true)
  })

  it('列表失败显示错误并可重试', async () => {
    const list = vi
      .fn()
      .mockRejectedValueOnce(new Error('网络错误'))
      .mockResolvedValueOnce({
        items: [DEMO_MEDIA[0]!],
        pagination: { page: 1, page_size: 20, total: 1, total_pages: 1 },
      })
    const repository: MediaRepository = {
      list,
      get: async () => undefined,
      upload: async () => DEMO_MEDIA[0]!,
      delete: async () => undefined,
      references: () => [],
    }
    const wrapper = mountView(repository)
    await flushPromises()

    expect(wrapper.find('[data-testid="list-error"]').text()).toContain('网络错误')
    await wrapper.find('[data-testid="retry-list"]').trigger('click')
    await flushPromises()

    expect(wrapper.findAll('[data-testid="media-item"]')).toHaveLength(1)
  })
})

function emptyList(): MediaList {
  return { items: [], pagination: { page: 1, page_size: 20, total: 0, total_pages: 0 } }
}

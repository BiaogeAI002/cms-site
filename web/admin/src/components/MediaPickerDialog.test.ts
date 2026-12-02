import { flushPromises, mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import { DEMO_MEDIA, DEMO_MEDIA_REFERENCES } from '../content/demo-content'
import type { MediaList } from '../content/media'
import { createMediaReferenceStore } from '../content/media-references'
import { createMockMediaRepository, type MediaRepository } from '../content/mock-media-repository'
import MediaPickerDialog from './MediaPickerDialog.vue'

function createRepository(): MediaRepository {
  return createMockMediaRepository(DEMO_MEDIA, {
    referenceStore: createMediaReferenceStore(DEMO_MEDIA_REFERENCES),
  })
}

function mountDialog(repository: MediaRepository = createRepository(), open = true) {
  return mount(MediaPickerDialog, { props: { open, repository } })
}

function emptyList(): MediaList {
  return { items: [], pagination: { page: 1, page_size: 6, total: 0, total_pages: 0 } }
}

describe('MediaPickerDialog', () => {
  it('关闭时不渲染对话框，打开后只列出图片', async () => {
    const wrapper = mountDialog(createRepository(), false)
    expect(wrapper.find('[role="dialog"]').exists()).toBe(false)

    await wrapper.setProps({ open: true })
    await flushPromises()

    expect(wrapper.find('[role="dialog"]').exists()).toBe(true)
    expect(wrapper.findAll('[data-testid="media-picker-select"]')).toHaveLength(3)
    expect(wrapper.text()).not.toContain('brand-guide.pdf')
  })

  it('选择媒体与关闭均向父组件发事件', async () => {
    const wrapper = mountDialog()
    await flushPromises()

    await wrapper.findAll('[data-testid="media-picker-select"]')[0]!.trigger('click')
    expect(wrapper.emitted('select')?.[0]).toEqual([DEMO_MEDIA[0]])

    await wrapper.find('[data-testid="media-picker-close"]').trigger('click')
    expect(wrapper.emitted('close')).toHaveLength(1)

    await wrapper.find('[role="dialog"]').trigger('keydown.esc')
    expect(wrapper.emitted('close')).toHaveLength(2)

    await wrapper.find('.media-picker__backdrop').trigger('click')
    expect(wrapper.emitted('close')).toHaveLength(3)
  })

  it('搜索时携带 q 与固定图片类型查询', async () => {
    const repository = createRepository()
    const list = vi.spyOn(repository, 'list')
    const wrapper = mountDialog(repository)
    await flushPromises()

    await wrapper.find('[data-testid="media-picker-query"]').setValue('team')
    await wrapper.find('form').trigger('submit')
    await flushPromises()

    expect(list).toHaveBeenLastCalledWith(
      expect.objectContaining({ kind: 'image', q: 'team', page: 1, page_size: 6 }),
    )
    expect(wrapper.findAll('[data-testid="media-picker-select"]')).toHaveLength(1)
  })

  it('分页按钮请求下一页', async () => {
    const list = vi.fn(async (query?: { page?: number }) => ({
      items: [DEMO_MEDIA[0]!],
      pagination: { page: query?.page ?? 1, page_size: 6, total: 7, total_pages: 2 },
    }))
    const repository: MediaRepository = {
      list,
      get: async () => undefined,
      upload: async () => DEMO_MEDIA[0]!,
      delete: async () => undefined,
      references: () => [],
    }
    const wrapper = mountDialog(repository)
    await flushPromises()

    await wrapper.find('[data-testid="media-picker-next"]').trigger('click')
    await flushPromises()

    expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ page: 2 }))
    expect(wrapper.find('[data-testid="media-picker-page"]').text()).toContain('第 2 / 2 页')

    await wrapper.find('[data-testid="media-picker-prev"]').trigger('click')
    await flushPromises()

    expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ page: 1 }))
    expect(wrapper.find('[data-testid="media-picker-page"]').text()).toContain('第 1 / 2 页')
  })

  it('空列表与加载失败显示对应状态', async () => {
    const emptyRepository: MediaRepository = {
      list: async () => emptyList(),
      get: async () => undefined,
      upload: async () => DEMO_MEDIA[0]!,
      delete: async () => undefined,
      references: () => [],
    }
    const emptyWrapper = mountDialog(emptyRepository)
    await flushPromises()
    expect(emptyWrapper.find('[data-testid="media-picker-empty"]').exists()).toBe(true)

    const brokenRepository: MediaRepository = {
      ...emptyRepository,
      list: async () => {
        throw new Error('媒体服务不可用')
      },
    }
    const brokenWrapper = mountDialog(brokenRepository)
    await flushPromises()
    expect(brokenWrapper.find('[data-testid="media-picker-error"]').text()).toContain('媒体服务不可用')
  })
})

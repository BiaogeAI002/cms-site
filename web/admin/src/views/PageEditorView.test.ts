import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent, h } from 'vue'
import { createMemoryHistory, createRouter, RouterView } from 'vue-router'
import { describe, expect, it, vi } from 'vitest'
import {
  BlockDefinitionRegistry,
  defaultBlockDefinitions,
  type BlockDataRequest,
  type BlockDataResolver,
  type BlockInstance,
} from '@cms/blocks'
import PageEditorView from './PageEditorView.vue'
import {
  createDemoPageDocument,
  createMockPageDocumentRepository,
  DEMO_PAGE_ID,
} from '../editor/mock-page-repository'
import type { PageDocument, PageDocumentRepository } from '../editor/page-document'
import { UNSAVED_CHANGES_MESSAGE } from '../editor/use-unsaved-changes'
import type { BlockSchemaProvider } from '../editor/schema-provider'

function createRepository(): PageDocumentRepository {
  const document = createDemoPageDocument()
  return {
    load: vi.fn(async (id: string) => (id === DEMO_PAGE_ID ? document : undefined)),
    save: vi.fn(async (next: PageDocument) => ({ ...next, revision: next.revision + 1 })),
  }
}

const resolver: BlockDataResolver = {
  resolveBatch: vi.fn(async (requests: readonly BlockDataRequest[]) =>
    Object.fromEntries(
      requests.map((request) => [request.blockId, { items: [{ title: '动态条目' }] }]),
    ),
  ),
}

const bundledProvider: BlockSchemaProvider = {
  name: 'test-bundled',
  async loadAll() {
    return defaultBlockDefinitions.list().map((definition) => definition.schema)
  },
  async loadType(type) {
    return defaultBlockDefinitions
      .list({ type })
      .map((definition) => definition.schema)
  },
}

function mountEditor(
  repository: PageDocumentRepository = createRepository(),
  extra: {
    schemaProvider?: BlockSchemaProvider
    resolver?: BlockDataResolver
    definitions?: BlockDefinitionRegistry
  } = {},
) {
  return mount(PageEditorView, {
    props: {
      pageId: DEMO_PAGE_ID,
      repository,
      resolver: extra.resolver ?? resolver,
      schemaProvider: extra.schemaProvider ?? bundledProvider,
      definitions: extra.definitions,
    },
    global: { stubs: { RouterLink: true } },
  })
}

function legacyHeroDocument(): PageDocument {
  const document = createDemoPageDocument()
  const legacyHero: BlockInstance = {
    id: 'legacy-hero',
    type: 'hero_banner',
    schema_version: '1.0',
    config: { title: '旧首页', image_media_id: 'media-hero' },
    slots: {
      actions: [
        {
          id: 'legacy-button',
          type: 'button_link',
          schema_version: '1.0',
          config: { label: '联系我们', href: '/contact' },
          slots: {},
        },
      ],
    },
  }
  return { ...document, blocks: [legacyHero] }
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
    expect(wrapper.find('[data-testid="dirty-indicator"]').exists()).toBe(false)
  })

  it('添加区块后标记 dirty，保存后清除 dirty 并调用仓库', async () => {
    // Arrange
    const repository = createRepository()
    const wrapper = mountEditor(repository)
    await flushPromises()

    // Act
    await wrapper.find('[data-testid="add-block"]').trigger('click')
    await flushPromises()

    // Assert
    expect(wrapper.findAll('[data-testid="block-list-item"]')).toHaveLength(7)
    expect(wrapper.find('[data-testid="dirty-indicator"]').exists()).toBe(true)

    // Act
    await wrapper.find('[data-testid="save-page"]').trigger('click')
    await flushPromises()

    // Assert
    expect(repository.save).toHaveBeenCalledTimes(1)
    expect(wrapper.find('[data-testid="save-message"]').text()).toContain('已保存到本地 mock')
    expect(wrapper.find('[data-testid="dirty-indicator"]').exists()).toBe(false)
  })

  it('未保存修改时 beforeunload 阻止关闭页签，无修改时不阻止', async () => {
    // Arrange
    const wrapper = mountEditor()
    await flushPromises()

    const cleanEvent = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(cleanEvent)
    expect(cleanEvent.defaultPrevented).toBe(false)

    // Act
    await wrapper.find('[data-testid="add-block"]').trigger('click')
    const dirtyEvent = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(dirtyEvent)

    // Assert
    expect(dirtyEvent.defaultPrevented).toBe(true)
  })

  it('未保存修改离开路由时弹出确认；选择留下或离开分别生效', async () => {
    // Arrange
    const repository = createRepository()
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        {
          path: '/pages',
          name: 'pages',
          component: defineComponent({ render: () => h('div', '页面列表') }),
        },
        {
          path: '/pages/:pageId/edit',
          name: 'page-editor',
          component: PageEditorView,
          props: (route) => ({
            pageId: String(route.params.pageId),
            repository,
            resolver,
            schemaProvider: bundledProvider,
          }),
        },
      ],
    })
    await router.push(`/pages/${DEMO_PAGE_ID}/edit`)
    await router.isReady()
    const wrapper = mount(defineComponent({ render: () => h(RouterView) }), {
      global: { plugins: [router], stubs: { RouterLink: true } },
    })
    await flushPromises()
    await wrapper.find('[data-testid="add-block"]').trigger('click')

    // Act：选择留下
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    await router.push('/pages')
    await flushPromises()

    // Assert
    expect(confirm).toHaveBeenCalledWith(UNSAVED_CHANGES_MESSAGE)
    expect(router.currentRoute.value.path).toBe(`/pages/${DEMO_PAGE_ID}/edit`)

    // Act：选择离开
    confirm.mockReturnValue(true)
    await router.push('/pages')
    await flushPromises()

    // Assert
    expect(router.currentRoute.value.path).toBe('/pages')
    expect(wrapper.text()).toContain('页面列表')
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

  it('支持查看、编辑、移除槽位内子区块', async () => {
    // Arrange
    const repository: PageDocumentRepository = {
      load: async () => legacyHeroDocument(),
      save: async (next) => next,
    }
    const wrapper = mountEditor(repository)
    await flushPromises()

    // Assert：legacy actions 子区块可见且通过 button_link 渲染
    expect(wrapper.findAll('[data-testid="slot-child-item"]')).toHaveLength(1)
    expect(wrapper.text()).toContain('联系我们')
    expect(wrapper.text()).toContain('当前槽位没有可新增的非 deprecated 区块类型')

    // Act：选中子区块编辑
    const editButton = wrapper
      .findAll('[data-testid="slot-child-item"] button')
      .find((button) => button.text() === '编辑')!
    await editButton.trigger('click')

    // Assert
    expect(wrapper.text()).toContain('按钮链接 · button_link@1.0')

    // Act：返回父区块后移除子区块
    await wrapper.findAll('[data-testid="block-list-item"]')[0]!.trigger('click')
    await wrapper.find('[data-testid="slot-remove"]').trigger('click')

    // Assert
    expect(wrapper.findAll('[data-testid="slot-child-item"]')).toHaveLength(0)
    expect(wrapper.text()).toContain('槽位为空')
  })

  it('切换已有区块版本时迁移配置并提示丢弃字段', async () => {
    // Arrange
    const repository: PageDocumentRepository = {
      load: async () => legacyHeroDocument(),
      save: async (next) => next,
    }
    const wrapper = mountEditor(repository)
    await flushPromises()

    // Act
    await wrapper.find('[data-testid="switch-target"]').setValue('hero_banner@1.1')
    await wrapper.find('[data-testid="switch-block"]').trigger('click')

    // Assert
    const notice = wrapper.find('[data-testid="switch-notice"]').text()
    expect(notice).toContain('hero_banner@1.1')
    expect(notice).toContain('image_media_id')
    expect(notice).toContain('actions')
    expect(wrapper.findAll('[data-testid="slot-section"]')).toHaveLength(0)
  })

  it('通过 schema provider 读取服务端 schema，并展示来源与覆盖数量', async () => {
    // Arrange
    const loadAll = vi.fn(async () => [
      defaultBlockDefinitions.get('hero_banner', '1.1')!.schema,
      defaultBlockDefinitions.get('footer', '1.0')!.schema,
    ])
    const provider: BlockSchemaProvider = {
      name: 'mock-api-044',
      loadAll,
      loadType: async () => [],
    }

    // Act
    const wrapper = mountEditor(createRepository(), { schemaProvider: provider })
    await flushPromises()

    // Assert
    expect(loadAll).toHaveBeenCalledTimes(1)
    expect(wrapper.find('[data-testid="schema-source"]').text()).toContain('mock-api-044')
    expect(wrapper.find('[data-testid="schema-source"]').text()).toContain('2 条覆盖')
    expect(wrapper.find('[data-testid="schema-warning"]').exists()).toBe(false)
  })

  it('schema provider 失败时回退到随包 schema 并提示', async () => {
    const provider: BlockSchemaProvider = {
      name: 'broken-api',
      loadAll: async () => {
        throw new Error('network down')
      },
      loadType: async () => [],
    }

    const wrapper = mountEditor(createRepository(), { schemaProvider: provider })
    await flushPromises()

    expect(wrapper.find('[data-testid="schema-warning"]').text()).toContain('回退到随包 schema')
    expect(wrapper.find('[data-testid="schema-source"]').text()).toContain('bundled')
  })

  it('缓存结构损坏时容错加载并支持重置', async () => {
    // Arrange
    localStorage.clear()
    const storageKey = 'cms.view.corrupt'
    const seed = createDemoPageDocument()
    localStorage.setItem(
      storageKey,
      JSON.stringify([{ ...seed, blocks: [null, seed.blocks[1]] }]),
    )
    const repository = createMockPageDocumentRepository(undefined, {
      storageKey,
      persist: true,
    })

    // Act
    const wrapper = mountEditor(repository)
    await flushPromises()

    // Assert：不白屏、显示提示与重置入口
    expect(wrapper.find('[data-testid="load-warning"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="storage-issues"]').text()).toContain('损坏区块')
    expect(wrapper.findAll('[data-testid="block-list-item"]').length).toBeGreaterThan(0)

    // Act
    await wrapper.find('[data-testid="reset-storage"]').trigger('click')
    await flushPromises()

    // Assert
    expect(wrapper.findAll('[data-testid="block-list-item"]')).toHaveLength(6)
    expect(wrapper.find('[data-testid="storage-issues"]').exists()).toBe(false)
  })

  it('排序、删除与保存后重新加载保持一致', async () => {
    // Arrange：使用有状态的本地仓库，验证保存后重新挂载的数据。
    localStorage.clear()
    const repository = createMockPageDocumentRepository(undefined, {
      storageKey: 'cms.view.persist',
      persist: true,
    })
    const wrapper = mountEditor(repository)
    await flushPromises()
    const firstTitle = wrapper.findAll('[data-testid="block-list-item"]')[0]!.text()

    // Act：下移首个区块
    const downButton = wrapper.findAll('[aria-label="下移区块"]')[0]!
    await downButton.trigger('click')

    // Assert：顺序变化
    expect(wrapper.findAll('[data-testid="block-list-item"]')[0]!.text()).not.toBe(firstTitle)

    // Act：删除首个区块
    await wrapper.findAll('[aria-label="移除区块"]')[0]!.trigger('click')

    // Assert
    expect(wrapper.findAll('[data-testid="block-list-item"]')).toHaveLength(5)

    // Act：保存并重新加载
    await wrapper.find('[data-testid="save-page"]').trigger('click')
    await flushPromises()
    wrapper.unmount()

    const reloaded = mountEditor(repository)
    await flushPromises()

    // Assert
    expect(reloaded.findAll('[data-testid="block-list-item"]')).toHaveLength(5)
    expect(reloaded.find('.page-editor__meta').text()).toContain('revision 4')
  })
})


describe('页面编辑器容错与交互分支', () => {
  function invalidPageRepository(): PageDocumentRepository {
    return {
      load: async () =>
        ({ id: 'broken', title: '坏页面', slug: 'broken', revision: 1, blocks: 'oops' }) as unknown as PageDocument,
      save: async (next) => next,
      getIssues: () => ['缓存中的旧问题'],
    }
  }

  it('空页面展示空状态并允许添加区块', async () => {
    const document = createDemoPageDocument()
    const repository: PageDocumentRepository = {
      load: async () => ({ ...document, blocks: [] }),
      save: async (next) => next,
    }
    const wrapper = mountEditor(repository)
    await flushPromises()

    expect(wrapper.text()).toContain('页面还没有区块')
    expect(wrapper.text()).toContain('选择左侧区块以编辑配置')
    expect(wrapper.text()).toContain('添加区块后在此预览')
    expect(wrapper.find('[data-testid="save-page"]').attributes('disabled')).toBeUndefined()
  })

  it('无效 config 显示校验问题并禁用保存', async () => {
    const document = createDemoPageDocument()
    const invalidHero: BlockInstance = {
      id: 'bad-hero',
      type: 'hero_banner',
      schema_version: '1.1',
      config: { title: 42 },
      slots: {},
    }
    const repository: PageDocumentRepository = {
      load: async () => ({ ...document, blocks: [invalidHero] }),
      save: async (next) => next,
    }
    const wrapper = mountEditor(repository)
    await flushPromises()

    expect(wrapper.text()).toContain('1 个校验问题')
    expect(wrapper.find('.page-editor__block-badge').text()).toBe('!')
    expect(wrapper.find('.page-editor__issue-list').text()).toContain('config.title')
    expect(wrapper.find('[data-testid="save-page"]').attributes('disabled')).toBeDefined()
  })

  it('数据解析失败时提示但不阻断编辑', async () => {
    const failingResolver: BlockDataResolver = {
      resolveBatch: async () => {
        throw new Error('resolver down')
      },
    }
    const wrapper = mountEditor(createRepository(), { resolver: failingResolver })
    await flushPromises()

    expect(wrapper.text()).toContain('区块数据解析失败：resolver down')
    expect(wrapper.findAll('[data-testid="block-list-item"]')).toHaveLength(6)
  })

  it('保存失败时显示错误信息', async () => {
    const repository: PageDocumentRepository = {
      load: async () => createDemoPageDocument(),
      save: async () => {
        throw new Error('save down')
      },
    }
    const wrapper = mountEditor(repository)
    await flushPromises()

    await wrapper.find('[data-testid="save-page"]').trigger('click')
    await flushPromises()

    expect(wrapper.text()).toContain('保存失败：save down')
  })

  it('加载失败与页面结构损坏时给出明确错误', async () => {
    const failing: PageDocumentRepository = {
      load: async () => {
        throw new Error('load down')
      },
      save: async (next) => next,
    }
    const failedWrapper = mountEditor(failing)
    await flushPromises()
    expect(failedWrapper.find('[data-testid="load-error"]').text()).toContain(
      '加载页面失败：load down',
    )

    const corruptWrapper = mountEditor(invalidPageRepository())
    await flushPromises()
    expect(corruptWrapper.find('[data-testid="load-error"]').text()).toContain('数据结构损坏')
    expect(corruptWrapper.find('[data-testid="storage-issues"]').text()).toContain('缓存中的旧问题')
  })

  it('区块数组内含损坏项时容错提示并保留合法区块', async () => {
    const document = createDemoPageDocument()
    const repository: PageDocumentRepository = {
      load: async () => ({ ...document, blocks: [null, document.blocks[0]] }) as unknown as PageDocument,
      save: async (next) => next,
    }
    const wrapper = mountEditor(repository)
    await flushPromises()

    expect(wrapper.find('[data-testid="load-warning"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="storage-issues"]').text()).toContain('损坏区块')
    expect(wrapper.findAll('[data-testid="block-list-item"]')).toHaveLength(1)
  })

  it('服务端返回未随包发布的 schema 时提示并忽略', async () => {
    const provider: BlockSchemaProvider = {
      name: 'mock-api-044',
      loadAll: async () => [
        {
          ...defaultBlockDefinitions.get('hero_banner', '1.1')!.schema,
          type: 'future_block',
          title: '未来区块',
        },
      ],
      loadType: async () => [],
    }
    const wrapper = mountEditor(createRepository(), { schemaProvider: provider })
    await flushPromises()

    expect(wrapper.find('[data-testid="schema-warning"]').text()).toContain('没有对应 View/Edit')
    expect(wrapper.find('[data-testid="schema-source"]').text()).toContain('0 条覆盖')
  })

  it('重置失败时显示错误信息', async () => {
    const document = createDemoPageDocument()
    const repository: PageDocumentRepository = {
      load: async () => ({ ...document, blocks: [null, document.blocks[0]] }) as unknown as PageDocument,
      save: async (next) => next,
      getIssues: () => ['损坏记录'],
      reset: async () => {
        throw new Error('reset down')
      },
    }
    const wrapper = mountEditor(repository)
    await flushPromises()

    await wrapper.find('[data-testid="reset-storage"]').trigger('click')
    await flushPromises()

    expect(wrapper.text()).toContain('重置失败：reset down')
  })

  it('添加区块遇到无效选择时不做修改', async () => {
    const wrapper = mountEditor()
    await flushPromises()

    const select = wrapper.find('#add-block-type')
    ;(select.element as HTMLSelectElement).value = ''
    await select.trigger('change')
    await wrapper.find('[data-testid="add-block"]').trigger('click')

    expect(wrapper.findAll('[data-testid="block-list-item"]')).toHaveLength(6)
  })

  it('切换下拉为空或选择当前版本时不做修改', async () => {
    const wrapper = mountEditor()
    await flushPromises()

    const select = wrapper.find('[data-testid="switch-target"]')
    ;(select.element as HTMLSelectElement).value = ''
    await select.trigger('change')
    await wrapper.find('[data-testid="switch-block"]').trigger('click')
    expect(wrapper.find('[data-testid="switch-notice"]').exists()).toBe(false)

    await select.setValue('navigation@1.0')
    await wrapper.find('[data-testid="switch-block"]').trigger('click')
    expect(wrapper.find('[data-testid="switch-notice"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="dirty-indicator"]').exists()).toBe(false)
  })

  it('区块列表支持键盘 Enter/Space 选择', async () => {
    const wrapper = mountEditor()
    await flushPromises()
    const items = wrapper.findAll('[data-testid="block-list-item"]')

    await items[1]!.trigger('keydown.enter')
    expect(items[1]!.classes()).toContain('page-editor__block--active')

    await items[2]!.trigger('keydown.space')
    expect(items[2]!.classes()).toContain('page-editor__block--active')
  })

  it('加载中显示占位，槽位为空与媒体未解析时给出可见提示', async () => {
    let resolveLoad: ((page: PageDocument) => void) | undefined
    const repository: PageDocumentRepository = {
      load: () =>
        new Promise<PageDocument>((resolve) => {
          resolveLoad = resolve
        }),
      save: async (next) => next,
    }
    const wrapper = mountEditor(repository)

    expect(wrapper.text()).toContain('正在加载页面')

    const document = createDemoPageDocument()
    const legacy: BlockInstance = {
      id: 'legacy',
      type: 'hero_banner',
      schema_version: '1.0',
      config: { title: '旧首页', image_media_id: 'missing-media' },
      slots: { actions: [] },
    }
    resolveLoad!({ ...document, blocks: [legacy] })
    await flushPromises()

    expect(wrapper.text()).toContain('槽位为空')
    expect(wrapper.find('[data-cms-media-unresolved="missing-media"]').exists()).toBe(true)
  })
})


it('缓存有问题但仓库不提供重置时不显示重置入口', async () => {
  const repository: PageDocumentRepository = {
    load: async () => createDemoPageDocument(),
    save: async (next) => next,
    getIssues: () => ['来自旧缓存的问题'],
  }
  const wrapper = mountEditor(repository)
  await flushPromises()

  expect(wrapper.find('[data-testid="storage-issues"]').text()).toContain('来自旧缓存的问题')
  expect(wrapper.find('[data-testid="reset-storage"]').exists()).toBe(false)
})

it('保存抛出非 Error 值时仍能显示错误文本', async () => {
  const repository: PageDocumentRepository = {
    load: async () => createDemoPageDocument(),
    save: async () => {
      throw 'plain failure'
    },
  }
  const wrapper = mountEditor(repository)
  await flushPromises()

  await wrapper.find('[data-testid="save-page"]').trigger('click')
  await flushPromises()

  expect(wrapper.text()).toContain('保存失败：plain failure')
})


describe('切换目标过滤与槽位新增', () => {
  it('切换下拉不提供其他 deprecated 或 button_link 目标，但保留当前 deprecated 版本', async () => {
    const repository: PageDocumentRepository = {
      load: async () => legacyHeroDocument(),
      save: async (next) => next,
    }
    const wrapper = mountEditor(repository)
    await flushPromises()

    const values = wrapper
      .findAll('[data-testid="switch-target"] option')
      .map((option) => option.attributes('value'))

    expect(values).toContain('hero_banner@1.1')
    expect(values).toContain('hero_banner@1.0')
    expect(values).not.toContain('button_link@1.0')
  })

  it('槽位子区块的切换目标受父槽位 allowed_types 限制', async () => {
    const repository: PageDocumentRepository = {
      load: async () => legacyHeroDocument(),
      save: async (next) => next,
    }
    const wrapper = mountEditor(repository)
    await flushPromises()

    // 选中 button_link 子区块
    const editButton = wrapper
      .findAll('[data-testid="slot-child-item"] button')
      .find((button) => button.text() === '编辑')!
    await editButton.trigger('click')

    const values = wrapper
      .findAll('[data-testid="switch-target"] option')
      .map((option) => option.attributes('value'))

    expect(values).toEqual(['button_link@1.0'])
  })

  it('槽位存在非 deprecated 允许类型时提供新增 UI 并插入子区块', async () => {
    // Arrange：自定义注册表增加一个允许 image 子区块的 section 容器。
    const registry = new BlockDefinitionRegistry()
    registry.registerAll(defaultBlockDefinitions.list())
    const heroSchema = defaultBlockDefinitions.get('hero_banner', '1.1')!.schema
    registry.register({
      type: 'section',
      version: '1.0',
      defaults: {},
      dataRequirement: null,
      schema: {
        ...heroSchema,
        type: 'section',
        schema_version: '1.0',
        title: '容器',
        config_schema: { type: 'object', additionalProperties: false },
        slots: [
          {
            name: 'children',
            description: '子区块',
            allowed_types: ['image'],
            minItems: 0,
            maxItems: 50,
            uniqueItems: false,
          },
        ],
      },
      view: defaultBlockDefinitions.get('hero_banner', '1.1')!.view,
      edit: defaultBlockDefinitions.get('hero_banner', '1.1')!.edit,
    })

    const document = createDemoPageDocument()
    const sectionBlock: BlockInstance = {
      id: 'section-1',
      type: 'section',
      schema_version: '1.0',
      config: {},
      slots: { children: [] },
    }
    const repository: PageDocumentRepository = {
      load: async () => ({ ...document, blocks: [sectionBlock] }),
      save: async (next) => next,
    }

    // Act
    const wrapper = mountEditor(repository, { definitions: registry })
    await flushPromises()

    // Assert：下拉只列 image，点击后插入合法子区块
    const options = wrapper.findAll('[data-testid="slot-add"]')
    expect(options).toHaveLength(1)
    await wrapper.find('[data-testid="slot-add"]').trigger('click')
    await flushPromises()
    // 新增后自动选中子区块；返回父区块检查槽位列表。
    await wrapper.findAll('[data-testid="block-list-item"]')[0]!.trigger('click')

    expect(wrapper.findAll('[data-testid="slot-child-item"]')).toHaveLength(1)
    expect(wrapper.find('[data-testid="slot-child-item"]').text()).toContain('image@1.0')
  })
})

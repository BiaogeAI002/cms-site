import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  BlockDefinitionRegistry,
  defaultBlockDefinitions,
  validateBlockConfig,
} from '@cms/blocks'
import {
  addBlock,
  addBlockToSlot,
  availableBlockDefinitions,
  availableSlotDefinitions,
  cloneJson,
  createBlockInstance,
  findBlockById,
  findBlockDepth,
  findBlockSlot,
  generateBlockId,
  moveBlock,
  moveBlockBy,
  removeBlockAt,
  removeBlockById,
  sanitizePageDocument,
  sanitizeBlockInstance,
  switchBlockDefinition,
  updateBlockById,
  updateBlockConfig,
  validatePageBlocks,
} from './page-document'
import {
  createDemoPageDocument,
  createMockPageDocumentRepository,
  DEMO_PAGE_ID,
  isPageDocument,
} from './mock-page-repository'
import type { BlockInstance } from '@cms/blocks'

const heroDefinition = defaultBlockDefinitions.get('hero_banner', '1.1')!

function block(id: string, config: Record<string, unknown> = {}): BlockInstance {
  return {
    id,
    type: 'hero_banner',
    schema_version: '1.1',
    config,
    slots: {},
  }
}

describe('页面文档操作', () => {
  it('新建区块复制默认配置并带空槽位', () => {
    const instance = createBlockInstance(heroDefinition, 'block-1')

    expect(instance).toMatchObject({
      id: 'block-1',
      type: 'hero_banner',
      schema_version: '1.1',
      slots: {},
    })
    expect(instance.config.title).toBe(heroDefinition.defaults.title)
    expect(instance.config).not.toBe(heroDefinition.defaults)
  })

  it('添加、移除与移动区块不修改原数组', () => {
    const original = [block('a'), block('b')]

    const added = addBlock(original, heroDefinition, 'c')
    expect(added).toHaveLength(3)
    expect(original).toHaveLength(2)

    const removed = removeBlockAt(added, 1)
    expect(removed.map((item) => item.id)).toEqual(['a', 'c'])
    expect(removeBlockAt(added, 9)).toHaveLength(3)

    const moved = moveBlock(added, 0, 2)
    expect(moved.map((item) => item.id)).toEqual(['b', 'c', 'a'])
    expect(moveBlock(added, -1, 0)).toHaveLength(3)
    expect(moveBlock(added, 0, 9)).toHaveLength(3)

    expect(moveBlockBy(added, 0, 1).map((item) => item.id)).toEqual(['b', 'a', 'c'])
  })

  it('更新配置时替换目标区块并深拷贝新配置', () => {
    const original = [block('a'), block('b', { title: '旧标题' })]
    const config = { title: '新标题' }

    const next = updateBlockConfig(original, 1, config)

    expect(next[1]?.config.title).toBe('新标题')
    expect(next[1]?.config).not.toBe(config)
    expect(original[1]?.config.title).toBe('旧标题')
    expect(updateBlockConfig(original, 9, config)).not.toBe(original)
  })

  it('保存前校验未知区块与 schema 错误', () => {
    const demo = createDemoPageDocument()
    expect(validatePageBlocks(demo.blocks)).toEqual([])

    const broken: BlockInstance[] = [
      { id: 'unknown', type: 'carousel', schema_version: '9.9', config: {}, slots: {} },
      block('hero', { title: 42 }),
    ]
    const issues = validatePageBlocks(broken)

    expect(issues.map((issue) => issue.path)).toEqual(['blocks[0]', 'blocks[1].config.title'])
    expect(issues[0]?.message).toContain('未知区块类型')
    expect(issues[0]?.blockId).toBe('unknown')
  })

  it('添加列表只包含每种类型的最新非 deprecated 版本', () => {
    const definitions = availableBlockDefinitions()

    expect(definitions.map((definition) => definition.type)).toEqual([
      'footer',
      'hero_banner',
      'image',
      'list',
      'navigation',
      'rich_text',
    ])
    expect(definitions.find((definition) => definition.type === 'hero_banner')?.version).toBe('1.1')
  })

  it('生成唯一的区块 id', () => {
    const first = generateBlockId()
    const second = generateBlockId()

    expect(typeof first).toBe('string')
    expect(first.length).toBeGreaterThan(10)
    expect(first).not.toBe(second)
  })

  it('cloneJson 深拷贝嵌套结构', () => {
    const source = { blocks: [{ text: '原文' }] }
    const copy = cloneJson(source)
    copy.blocks[0]!.text = '副本'

    expect(source.blocks[0]?.text).toBe('原文')
  })
})

describe('mock 页面仓库', () => {
  it('加载演示页面并返回副本', async () => {
    const repository = createMockPageDocumentRepository(undefined, { persist: false })
    const page = await repository.load(DEMO_PAGE_ID)

    expect(page?.id).toBe(DEMO_PAGE_ID)
    expect(page?.blocks).toHaveLength(6)
    expect(await repository.load('missing')).toBeUndefined()
  })

  it('保存后 revision 递增，并在持久化开启时写入 localStorage', async () => {
    // Arrange
    localStorage.clear()
    const document = createDemoPageDocument()
    const repository = createMockPageDocumentRepository([document], {
      storageKey: 'cms.test.pages',
      persist: true,
    })

    // Act
    const saved = await repository.save(document)
    const reloaded = createMockPageDocumentRepository([document], {
      storageKey: 'cms.test.pages',
      persist: true,
    })

    // Assert
    expect(saved.revision).toBe(document.revision + 1)
    expect((await reloaded.load(document.id))?.revision).toBe(document.revision + 1)
  })

  it('本地缓存不是合法 JSON 时回退到种子数据并记录问题', async () => {
    localStorage.setItem('cms.test.broken', '{not-json')
    const repository = createMockPageDocumentRepository(undefined, {
      storageKey: 'cms.test.broken',
      persist: true,
    })

    expect((await repository.load(DEMO_PAGE_ID))?.revision).toBe(3)
    expect(repository.getIssues?.().join('')).toContain('无法解析')
  })

  it('本地缓存 JSON 合法但区块结构损坏时容错加载并记录问题', async () => {
    // Arrange：页面字段合法，blocks 中出现 null 与槽位内 null。
    const seed = createDemoPageDocument()
    localStorage.setItem(
      'cms.test.corrupt',
      JSON.stringify([
        {
          ...seed,
          blocks: [
            null,
            { ...seed.blocks[1], slots: { actions: [null] } },
            seed.blocks[2],
          ],
        },
      ]),
    )

    // Act
    const repository = createMockPageDocumentRepository(undefined, {
      storageKey: 'cms.test.corrupt',
      persist: true,
    })
    const page = await repository.load(DEMO_PAGE_ID)

    // Assert：合法区块保留，损坏项被丢弃；问题列表提示编辑器可重置。
    expect(page?.blocks.length).toBeGreaterThan(0)
    expect(page?.blocks.some((block) => block?.id === 'block-rich-text')).toBe(true)
    expect(repository.getIssues?.().join('')).toContain('损坏区块')

    // Act：重置恢复种子数据
    await repository.reset?.(DEMO_PAGE_ID)

    // Assert
    expect((await repository.load(DEMO_PAGE_ID))?.blocks).toHaveLength(6)
    expect(repository.getIssues?.()).toEqual([])
  })

  it('页面级结构损坏的缓存条目被忽略，种子数据仍可用', async () => {
    localStorage.setItem(
      'cms.test.invalid-page',
      JSON.stringify([{ id: 'broken', title: 'x', slug: 'x', revision: 1, blocks: 'oops' }]),
    )
    const repository = createMockPageDocumentRepository(undefined, {
      storageKey: 'cms.test.invalid-page',
      persist: true,
    })

    expect((await repository.load(DEMO_PAGE_ID))?.blocks).toHaveLength(6)
    expect(repository.getIssues?.().join('')).toContain('页面结构损坏')
  })

  it('保存损坏页面时明确拒绝，不写入缓存', async () => {
    const repository = createMockPageDocumentRepository(undefined, { persist: false })
    const document = createDemoPageDocument()

    await expect(
      repository.save({ ...document, blocks: [null] as unknown as BlockInstance[] }),
    ).rejects.toThrow(/结构损坏/)
  })
})


describe('槽位与区块树操作', () => {
  function legacyHero(): BlockInstance {
    return {
      id: 'legacy-hero',
      type: 'hero_banner',
      schema_version: '1.0',
      config: { title: '旧首页' },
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
  }

  it('递归查找、更新与移除槽位内区块', () => {
    const blocks = [legacyHero()]

    expect(findBlockById(blocks, 'legacy-button')?.type).toBe('button_link')
    expect(findBlockDepth(blocks, 'legacy-hero')).toBe(0)
    expect(findBlockDepth(blocks, 'legacy-button')).toBe(1)
    expect(findBlockDepth(blocks, 'missing')).toBeUndefined()

    const updated = updateBlockById(blocks, 'legacy-button', (block) => ({
      ...block,
      config: { ...block.config, label: '新按钮' },
    }))
    expect(findBlockById(updated, 'legacy-button')?.config.label).toBe('新按钮')
    expect(findBlockById(blocks, 'legacy-button')?.config.label).toBe('联系我们')

    const removed = removeBlockById(updated, 'legacy-button')
    expect(findBlockById(removed, 'legacy-button')).toBeUndefined()
    expect(removeBlockById(blocks, 'missing')[0]).toBe(blocks[0])
  })

  it('按槽位添加子区块并保持不可变', () => {
    const blocks = [legacyHero()]
    const buttonLink = defaultBlockDefinitions.get('button_link', '1.0')!

    const next = addBlockToSlot(blocks, 'legacy-hero', 'actions', buttonLink, 'new-button')

    expect(findBlockById(next, 'new-button')?.type).toBe('button_link')
    expect(blocks[0]?.slots.actions).toHaveLength(1)
    expect(next[0]?.slots.actions).toHaveLength(2)
  })

  it('槽位新增候选排除 deprecated 类型', () => {
    const slot = { allowed_types: ['button_link'] }
    expect(availableSlotDefinitions(slot)).toEqual([])
  })

  it('保存校验覆盖槽位类型与结构上限', () => {
    const issue = validatePageBlocks([legacyHero()])
    expect(issue).toEqual([])

    const wrongChild = {
      ...legacyHero(),
      slots: {
        actions: [
          {
            id: 'wrong',
            type: 'image',
            schema_version: '1.0',
            config: { src: '/a.svg', alt: 'a' },
            slots: {},
          },
        ],
      },
    }
    expect(validatePageBlocks([wrongChild]).map((item) => item.message).join()).toContain(
      '槽位不允许',
    )
  })
})

describe('切换区块类型/版本', () => {
  it('1.0 → 1.1 保留兼容 config，丢弃 image_media_id 与未声明槽位', () => {
    // Arrange
    const legacy: BlockInstance = {
      id: 'legacy-hero',
      type: 'hero_banner',
      schema_version: '1.0',
      config: { title: '旧首页', subtitle: '副标题', image_media_id: 'media-1', align: 'center' },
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
    const target = defaultBlockDefinitions.get('hero_banner', '1.1')!

    // Act
    const result = switchBlockDefinition(legacy, target)

    // Assert
    expect(result.block.type).toBe('hero_banner')
    expect(result.block.schema_version).toBe('1.1')
    expect(result.block.config).toMatchObject({
      title: '旧首页',
      subtitle: '副标题',
      align: 'center',
      image_alt: '',
    })
    expect(result.droppedConfigKeys).toEqual(['image_media_id'])
    expect(result.droppedSlotNames).toEqual(['actions'])
    expect(result.block.slots).toEqual({})
    expect(validateBlockConfig(target.schema, result.block.config)).toEqual([])
  })

  it('切换不同类型时回退到目标默认配置并通过校验', () => {
    const hero = createBlockInstance(defaultBlockDefinitions.get('hero_banner', '1.1')!, 'hero')
    const image = defaultBlockDefinitions.get('image', '1.0')!

    const result = switchBlockDefinition(hero, image)

    expect(result.block.type).toBe('image')
    expect(result.block.config).toEqual(image.defaults)
    expect(validateBlockConfig(image.schema, result.block.config)).toEqual([])
    expect(result.droppedConfigKeys.length).toBeGreaterThan(0)
  })

  it('切换回相同版本时保留所有字段', () => {
    const hero = createBlockInstance(defaultBlockDefinitions.get('hero_banner', '1.1')!, 'hero')
    const result = switchBlockDefinition(
      hero,
      defaultBlockDefinitions.get('hero_banner', '1.1')!,
    )

    expect(result.droppedConfigKeys).toEqual([])
    expect(result.droppedSlotNames).toEqual([])
    expect(result.block.config).toEqual(hero.config)
  })
})

describe('本地缓存结构容错', () => {
  const corruptBlock = { id: 'bad', type: 'hero_banner', schema_version: '1.1', config: {}, slots: { actions: [null] } }

  it('丢弃损坏区块并统计数量，保留合法内容', () => {
    const page = {
      id: 'page-1',
      title: '页面',
      slug: 'page',
      revision: 1,
      blocks: [null, createBlockInstance(defaultBlockDefinitions.get('hero_banner', '1.1')!, 'ok'), corruptBlock],
    }

    const result = sanitizePageDocument(page)

    expect(result.page?.blocks).toHaveLength(2)
    expect(result.discarded).toBe(2)
    expect(result.page?.blocks[1]?.slots.actions).toEqual([])
  })

  it('重复 id 与超深区块被丢弃', () => {
    const duplicate = {
      id: 'dup',
      title: '页面',
      slug: 'page',
      revision: 1,
      blocks: [
        createBlockInstance(defaultBlockDefinitions.get('hero_banner', '1.1')!, 'same'),
        createBlockInstance(defaultBlockDefinitions.get('hero_banner', '1.1')!, 'same'),
      ],
    }
    expect(sanitizePageDocument(duplicate).discarded).toBe(1)

    let nested: Record<string, unknown> = {
      id: 'leaf',
      type: 'hero_banner',
      schema_version: '1.0',
      config: { title: '叶子' },
      slots: {},
    }
    for (let depth = 0; depth < 7; depth += 1) {
      nested = {
        id: `parent-${depth}`,
        type: 'hero_banner',
        schema_version: '1.0',
        config: { title: '父级' },
        slots: { actions: [nested] },
      }
    }
    const result = sanitizePageDocument({ ...duplicate, blocks: [nested] })
    expect(result.discarded).toBeGreaterThan(0)
  })

  it('页面级结构损坏返回空页面结果', () => {
    expect(sanitizePageDocument(null).page).toBeUndefined()
    expect(sanitizePageDocument({ id: 'x', blocks: 'oops' }).page).toBeUndefined()
  })
})

describe('generateBlockId 兼容契约 UUID', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('缺少 randomUUID 时用 getRandomValues 生成 v4 UUID', () => {
    vi.stubGlobal('crypto', {
      getRandomValues(array: Uint8Array) {
        array.fill(0xab)
        return array
      },
    })

    const id = generateBlockId()

    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
  })

  it('缺少安全随机数时明确报错而不是生成非法 id', () => {
    vi.stubGlobal('crypto', {})

    expect(() => generateBlockId()).toThrow(/安全随机数/)
  })
})


describe('区块树与切换的边界分支', () => {
  it('更新/移除不存在的区块时返回等值副本且不改变内容', () => {
    const blocks = [
      {
        id: 'hero',
        type: 'hero_banner',
        schema_version: '1.1',
        config: { title: '标题' },
        slots: {},
      } satisfies BlockInstance,
    ]

    expect(updateBlockById(blocks, 'missing', (block) => block)).toEqual(blocks)
    expect(removeBlockById(blocks, 'missing')).toEqual(blocks)
  })

  it('向未声明槽位添加子区块时创建新槽位', () => {
    const hero = createBlockInstance(defaultBlockDefinitions.get('hero_banner', '1.1')!, 'hero')
    const image = defaultBlockDefinitions.get('image', '1.0')!

    const next = addBlockToSlot([hero], 'hero', 'extra', image, 'child')

    expect(next[0]?.slots.extra).toHaveLength(1)
    expect(next[0]?.slots.extra?.[0]?.id).toBe('child')
  })

  it('切换时保留目标版本允许的槽位，并丢弃不允许的子类型', () => {
    const legacyTarget = defaultBlockDefinitions.get('hero_banner', '1.0')!
    const button = {
      id: 'button',
      type: 'button_link',
      schema_version: '1.0',
      config: { label: '按钮', href: '/' },
      slots: {},
    } satisfies BlockInstance
    const imageChild = {
      id: 'image',
      type: 'image',
      schema_version: '1.0',
      config: { src: '/a.svg', alt: 'a' },
      slots: {},
    } satisfies BlockInstance
    const block: BlockInstance = {
      id: 'hero',
      type: 'hero_banner',
      schema_version: '1.1',
      config: { title: '标题' },
      slots: { actions: [button, imageChild] },
    }

    const result = switchBlockDefinition(block, legacyTarget)

    expect(result.block.slots.actions).toEqual([button])
    expect(result.droppedSlotNames).toEqual(['actions'])
  })

  it('目标 schema 无 properties 时丢弃全部旧 config 并回退默认值', () => {
    const image = defaultBlockDefinitions.get('image', '1.0')!
    const target = {
      ...image,
      schema: { ...image.schema, config_schema: {} },
    }
    const block = createBlockInstance(defaultBlockDefinitions.get('hero_banner', '1.1')!, 'hero')

    const result = switchBlockDefinition(block, target)

    expect(result.block.config).toEqual(image.defaults)
    expect(result.droppedConfigKeys.length).toBeGreaterThan(0)
  })

  it('旧 config 字段不符合目标 schema 时丢弃该字段', () => {
    const legacyTarget = defaultBlockDefinitions.get('hero_banner', '1.0')!
    const block: BlockInstance = {
      id: 'hero',
      type: 'hero_banner',
      schema_version: '1.1',
      config: { title: 42, subtitle: '副标题' },
      slots: {},
    }

    const result = switchBlockDefinition(block, legacyTarget)

    expect(result.droppedConfigKeys).toContain('title')
    expect(result.block.config.title).toBe(legacyTarget.defaults.title)
    expect(result.block.config.subtitle).toBe('副标题')
  })

  it('availableBlockDefinitions 在自定义注册表中选择最高稳定版本', () => {
    const base = defaultBlockDefinitions.get('hero_banner', '1.1')!
    const registry = new BlockDefinitionRegistry()
    registry.register(base)
    registry.register({
      ...base,
      version: '1.2',
      schema: { ...base.schema, schema_version: '1.2', deprecated: false },
    })

    const definitions = availableBlockDefinitions(registry)

    expect(definitions).toHaveLength(1)
    expect(definitions[0]?.version).toBe('1.2')
  })

  it('availableSlotDefinitions 对空 allowed_types 返回全部类型', () => {
    const all = availableSlotDefinitions({ allowed_types: undefined })
    expect(all).toHaveLength(6)
    expect(availableSlotDefinitions({ allowed_types: [] })).toHaveLength(6)
    expect(
      availableSlotDefinitions({ allowed_types: ['image'] }).map((definition) => definition.type),
    ).toEqual(['image'])
  })
})

describe('sanitize 边界', () => {
  it('页面字段缺失或类型错误时返回空页面', () => {
    const valid = {
      id: 'page',
      title: '标题',
      slug: 'page',
      revision: 1,
      blocks: [],
    }

    for (const invalid of [
      null,
      {},
      { ...valid, id: '' },
      { ...valid, title: 42 },
      { ...valid, slug: 42 },
      { ...valid, revision: '1' },
      { ...valid, revision: 1.5 },
      { ...valid, revision: 0 },
      { ...valid, blocks: 'oops' },
    ]) {
      expect(sanitizePageDocument(invalid).page).toBeUndefined()
    }
  })

  it('区块字段缺失、槽位不是数组时丢弃或清理', () => {
    const valid = createBlockInstance(defaultBlockDefinitions.get('hero_banner', '1.1')!, 'hero')

    expect(sanitizeBlockInstance({ ...valid, type: '' }, 0).discarded).toBe(1)
    expect(sanitizeBlockInstance({ ...valid, config: null }, 0).discarded).toBe(1)
    expect(sanitizeBlockInstance({ ...valid, slots: 'oops' }, 0).discarded).toBe(1)

    const result = sanitizeBlockInstance({ ...valid, slots: { actions: 'oops' } }, 0)
    expect(result.discarded).toBe(1)
    expect(result.block?.slots.actions).toEqual([])
  })

  it('isPageDocument 只接受可通过校验的页面', () => {
    const valid = {
      id: 'page',
      title: '标题',
      slug: 'page',
      revision: 1,
      blocks: [],
    }

    expect(isPageDocument(valid)).toBe(true)
    expect(isPageDocument({ ...valid, blocks: [null] })).toBe(false)
    expect(isPageDocument(null)).toBe(false)
  })
})

describe('mock 仓库补充分支', () => {
  it('缓存是合法 JSON 但不是数组时提示并使用种子数据', async () => {
    localStorage.setItem('cms.test.not-array', '{}')
    const repository = createMockPageDocumentRepository(undefined, {
      storageKey: 'cms.test.not-array',
      persist: true,
    })

    expect((await repository.load(DEMO_PAGE_ID))?.blocks).toHaveLength(6)
    expect(repository.getIssues?.().join('')).toContain('格式不正确')
  })

  it('关闭持久化时保存只更新内存，reset 无 id 时恢复全部种子', async () => {
    const repository = createMockPageDocumentRepository(undefined, { persist: false })
    const document = createDemoPageDocument()

    const saved = await repository.save(document)
    expect(saved.revision).toBe(4)
    expect(localStorage.getItem('cms.m2.mock-pages.v1')).toBeNull()

    await repository.reset?.()
    expect((await repository.load(DEMO_PAGE_ID))?.revision).toBe(3)
  })
})


describe('mock 仓库存储异常分支', () => {
  it('reset 未知 id 时保留其他页面', async () => {
    const repository = createMockPageDocumentRepository(undefined, { persist: false })

    await repository.reset?.('missing-page')

    expect((await repository.load(DEMO_PAGE_ID))?.blocks).toHaveLength(6)
  })

  it('localStorage 写入失败不影响保存结果', async () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota exceeded')
    })
    const repository = createMockPageDocumentRepository(undefined, {
      storageKey: 'cms.test.quota',
      persist: true,
    })

    await expect(repository.save(createDemoPageDocument())).resolves.toMatchObject({ revision: 4 })
  })
})


describe('findBlockSlot', () => {
  it('返回槽位父区块、槽位名与 allowed_types', () => {
    const button = {
      id: 'button',
      type: 'button_link',
      schema_version: '1.0',
      config: { label: '按钮', href: '/' },
      slots: {},
    } satisfies BlockInstance
    const hero: BlockInstance = {
      id: 'hero',
      type: 'hero_banner',
      schema_version: '1.0',
      config: { title: '旧首页' },
      slots: { actions: [button] },
    }

    const location = findBlockSlot([hero], 'button')

    expect(location).toEqual({
      parentId: 'hero',
      parentType: 'hero_banner',
      slotName: 'actions',
      allowedTypes: ['button_link'],
    })
    expect(findBlockSlot([hero], 'hero')).toBeUndefined()
    expect(findBlockSlot([hero], 'missing')).toBeUndefined()
  })
})

import { describe, expect, it } from 'vitest'
import { defaultBlockDefinitions } from '@cms/blocks'
import {
  addBlock,
  availableBlockDefinitions,
  cloneJson,
  createBlockInstance,
  generateBlockId,
  moveBlock,
  moveBlockBy,
  removeBlockAt,
  updateBlockConfig,
  validatePageBlocks,
} from './page-document'
import {
  createDemoPageDocument,
  createMockPageDocumentRepository,
  DEMO_PAGE_ID,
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

  it('本地缓存损坏时回退到种子数据', async () => {
    localStorage.setItem('cms.test.broken', '{not-json')
    const repository = createMockPageDocumentRepository(undefined, {
      storageKey: 'cms.test.broken',
      persist: true,
    })

    expect((await repository.load(DEMO_PAGE_ID))?.revision).toBe(3)
  })
})

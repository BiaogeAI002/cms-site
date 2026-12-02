import { describe, expect, it, vi } from 'vitest'
import { BlockDefinitionRegistry } from '../definition-registry'
import { defaultBlockDefinitions } from '../default-definitions'
import {
  collectBlockDataRequests,
  createMockBlockDataResolver,
  resolvePageBlockData,
  type BlockDataRequest,
  type BlockDataResolver,
} from '../resolver/block-data-resolver'
import type { BlockNode } from '../types'
import { makeDefinition, makeSchema } from './helpers'

function listBlock(id: string): BlockNode {
  return { id, type: 'list', schema_version: '1.0', config: {}, slots: {} }
}

describe('collectBlockDataRequests', () => {
  it('只收集已注册且声明了 dataRequirement 的区块', () => {
    const requests = collectBlockDataRequests(
      [
        listBlock('list-1'),
        { id: 'hero-1', type: 'hero_banner', schema_version: '1.1', config: {}, slots: {} },
        { id: 'unknown', type: 'carousel', schema_version: '9.9', config: {}, slots: {} },
        { type: 'list', schema_version: '1.0', config: {}, slots: {} },
      ],
      defaultBlockDefinitions,
    )

    expect(requests).toEqual([
      {
        blockId: 'list-1',
        type: 'list',
        version: '1.0',
        requirement: { source: 'collection', collection: 'articles', limit: 6 },
      },
    ])
  })

  it('递归收集槽位内的动态区块，并按区块 id 去重', () => {
    // Arrange
    const registry = new BlockDefinitionRegistry()
    registry.register(
      makeDefinition({
        schema: makeSchema({
          slots: [{ name: 'children', description: '子区块', minItems: 0, maxItems: 50, uniqueItems: false }],
        }),
      }),
    )
    registry.register(defaultBlockDefinitions.get('list', '1.0')!)

    // Act
    const requests = collectBlockDataRequests(
      [
        {
          id: 'parent-1',
          type: 'hero_banner',
          schema_version: '1.0',
          config: {},
          slots: {
            children: [listBlock('list-1'), listBlock('list-1')],
            broken: 'not-an-array',
          },
        },
      ],
      registry,
    )

    // Assert
    expect(requests).toHaveLength(1)
    expect(requests[0]?.blockId).toBe('list-1')
  })

  it('超过嵌套深度上限后停止收集', () => {
    const registry = new BlockDefinitionRegistry()
    registry.register(
      makeDefinition({
        schema: makeSchema({
          slots: [{ name: 'children', description: '子区块', minItems: 0, maxItems: 50, uniqueItems: false }],
        }),
      }),
    )
    registry.register(defaultBlockDefinitions.get('list', '1.0')!)

    const parent = (index: number, child: BlockNode): BlockNode => ({
      id: `parent-${index}`,
      type: 'hero_banner',
      schema_version: '1.0',
      config: {},
      slots: { children: [child] },
    })

    // 6 层父区块后，列表位于 depth 6，超过上限 5。
    const deepList = listBlock('deep-list')
    const chain = parent(1, parent(2, parent(3, parent(4, parent(5, parent(6, deepList))))))
    expect(collectBlockDataRequests([chain], registry)).toEqual([])

    const shallowList = listBlock('shallow-list')
    const shallow = parent(1, parent(2, parent(3, parent(4, parent(5, shallowList)))))
    expect(collectBlockDataRequests([shallow], registry)[0]?.blockId).toBe('shallow-list')
  })
})

describe('resolvePageBlockData', () => {
  it('把整页请求一次性交给 resolver，并按区块 id 返回结果', async () => {
    // Arrange
    const resolver: BlockDataResolver = {
      resolveBatch: vi.fn(async (requests: readonly BlockDataRequest[]) =>
        Object.fromEntries(requests.map((request) => [request.blockId, { items: [] }])),
      ),
    }

    // Act
    const data = await resolvePageBlockData(
      [listBlock('a'), listBlock('b')],
      defaultBlockDefinitions,
      resolver,
    )

    // Assert
    expect(resolver.resolveBatch).toHaveBeenCalledTimes(1)
    expect(resolver.resolveBatch).toHaveBeenCalledWith([
      {
        blockId: 'a',
        type: 'list',
        version: '1.0',
        requirement: { source: 'collection', collection: 'articles', limit: 6 },
      },
      {
        blockId: 'b',
        type: 'list',
        version: '1.0',
        requirement: { source: 'collection', collection: 'articles', limit: 6 },
      },
    ])
    expect(data).toEqual({ a: { items: [] }, b: { items: [] } })
  })

  it('没有动态区块时不调用 resolver', async () => {
    const resolver: BlockDataResolver = { resolveBatch: vi.fn(async () => ({})) }

    const data = await resolvePageBlockData(
      [{ id: 'hero', type: 'hero_banner', schema_version: '1.1', config: {}, slots: {} }],
      defaultBlockDefinitions,
      resolver,
    )

    expect(resolver.resolveBatch).not.toHaveBeenCalled()
    expect(data).toEqual({})
  })

  it('resolver 返回非对象时按空映射处理', async () => {
    const resolver = {
      resolveBatch: async () => null as unknown as Record<string, unknown>,
    }

    await expect(
      resolvePageBlockData([listBlock('a')], defaultBlockDefinitions, resolver),
    ).resolves.toEqual({})
  })
})

describe('createMockBlockDataResolver', () => {
  it('按 collection 与 limit 返回 { items }', async () => {
    const resolver = createMockBlockDataResolver({
      articles: [{ title: '一' }, { title: '二' }, { title: '三' }],
    })

    const data = await resolver.resolveBatch([
      {
        blockId: 'list-1',
        type: 'list',
        version: '1.0',
        requirement: { source: 'collection', collection: 'articles', limit: 2 },
      },
      {
        blockId: 'list-2',
        type: 'list',
        version: '1.0',
        requirement: { source: 'collection', collection: 'articles' },
      },
      {
        blockId: 'list-3',
        type: 'list',
        version: '1.0',
        requirement: { source: 'collection' },
      },
      {
        blockId: 'nav-1',
        type: 'navigation',
        version: '1.0',
        requirement: { source: 'navigation', collection: 'nav' },
      },
    ])

    expect(data).toEqual({
      'list-1': { items: [{ title: '一' }, { title: '二' }] },
      'list-2': { items: [{ title: '一' }, { title: '二' }, { title: '三' }] },
    })
  })
})

import type { BlockDefinitionRegistry } from '../definition-registry'
import { isRecord } from '../guards'
import type { BlockDataRequirement, BlockNode } from '../types'

/** 单个区块的取数请求；保留区块 id 以便解析结果按 id 注入。 */
export interface BlockDataRequest {
  readonly blockId: string
  readonly type: string
  readonly version: string
  readonly requirement: BlockDataRequirement
}

/** 区块 id → 解析结果。渲染层按区块 id 取值，不按数组下标，避免排序后错位。 */
export type BlockDataMap = Readonly<Record<string, unknown>>

/**
 * 页面级统一取数接口：渲染层收集整页 dataRequirement 后一次性交给实现方，
 * 由 M4 的公开 API 客户端或 M2 的 mock 完成批量解析。
 */
export interface BlockDataResolver {
  resolveBatch(requests: readonly BlockDataRequest[]): Promise<BlockDataMap>
}

/** 与服务端区块嵌套上限一致；超深数据不再继续收集，避免损坏数据拖垮页面。 */
const MAX_BLOCK_DEPTH = 5

/**
 * 递归收集页面内所有动态区块的取数声明。
 * 未知区块、缺少 id 或没有 dataRequirement 的区块不产生请求；重复 id 只取第一次。
 */
export function collectBlockDataRequests(
  blocks: readonly BlockNode[],
  registry: BlockDefinitionRegistry,
  depth = 0,
): BlockDataRequest[] {
  const requests: BlockDataRequest[] = []
  const seenBlockIds = new Set<string>()

  const visit = (nodes: readonly BlockNode[], currentDepth: number): void => {
    if (currentDepth > MAX_BLOCK_DEPTH) return

    for (const node of nodes) {
      if (!isRecord(node)) continue

      const blockId = typeof node.id === 'string' && node.id.length > 0 ? node.id : undefined
      const type = typeof node.type === 'string' ? node.type : undefined
      const version = typeof node.schema_version === 'string' ? node.schema_version : undefined

      if (blockId && type && version) {
        const definition = registry.get(type, version)
        if (definition?.dataRequirement && !seenBlockIds.has(blockId)) {
          requests.push({
            blockId,
            type,
            version,
            requirement: definition.dataRequirement,
          })
          seenBlockIds.add(blockId)
        }
      }

      // 槽位结构来自历史数据，先确认是对象与数组再继续向下收集。
      if (isRecord(node.slots)) {
        for (const children of Object.values(node.slots)) {
          if (Array.isArray(children)) {
            visit(children.filter((child): child is BlockNode => isRecord(child)), currentDepth + 1)
          }
        }
      }
    }
  }

  visit(blocks, depth)
  return requests
}

/** 批量解析整页区块数据；没有动态区块时不调用 resolver，避免空请求。 */
export async function resolvePageBlockData(
  blocks: readonly BlockNode[],
  registry: BlockDefinitionRegistry,
  resolver: BlockDataResolver,
): Promise<BlockDataMap> {
  const requests = collectBlockDataRequests(blocks, registry)
  if (requests.length === 0) return {}

  const data = await resolver.resolveBatch(requests)
  return isRecord(data) ? data : {}
}

/**
 * M2 mock resolver：按 collection 从本地数据集取数并应用 limit。
 * 返回结构与公开端列表接口一致（`{ items }`），M4 替换为真实 API 调用即可。
 */
export function createMockBlockDataResolver(
  dataset: Readonly<Record<string, readonly unknown[]>>,
): BlockDataResolver {
  return {
    async resolveBatch(requests) {
      const result: Record<string, unknown> = {}

      for (const request of requests) {
        const { source, collection, limit } = request.requirement
        if (source !== 'collection' || !collection) continue

        const items = dataset[collection] ?? []
        const capped =
          typeof limit === 'number' && limit >= 0 ? items.slice(0, limit) : [...items]
        result[request.blockId] = { items: capped }
      }

      return result
    },
  }
}

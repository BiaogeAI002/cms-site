import {
  isRecord,
  type BlockDataMap,
  type BlockDataRequest,
  type BlockDataResolver,
} from '@cms/blocks'
import type { SiteRepository } from './repository'
import type { ArticleSummaryView } from './types'

/**
 * 页面级区块取数：整页 dataRequirement 一次性交给该 resolver，
 * 区块本身不发请求。列表区块统一映射为 `{items:[{title,description,href}]}`，
 * 与公开端文章列表字段对齐（summary → description，path → href）。
 */
export function createSiteBlockDataResolver(repository: SiteRepository): BlockDataResolver {
  return {
    async resolveBatch(requests: readonly BlockDataRequest[]): Promise<BlockDataMap> {
      const data: Record<string, unknown> = {}

      for (const request of requests) {
        const requirement = request.requirement
        if (requirement.source !== 'collection' || requirement.collection !== 'articles') continue

        const articles = await repository.listArticles({ limit: requirement.limit })
        data[request.blockId] = { items: articles.map(toListItem) }
      }

      return data
    },
  }
}

function toListItem(article: ArticleSummaryView): Record<string, string> {
  return { title: article.title, description: article.summary, href: article.path }
}

/** 区块插槽内的子区块数量与取数请求没有关系，这里只做防御性数据形状检查。 */
export function isBlockDataMap(value: unknown): value is BlockDataMap {
  return isRecord(value)
}

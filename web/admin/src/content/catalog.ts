import type { Channel, Tag } from './article'

/** 管理端只展示当前站点；契约的列表接口按会话站点隔离，没有 site_id 参数。 */
export interface SiteOption {
  readonly id: string
  readonly name: string
}

/**
 * 编辑器与列表页需要的频道/标签/站点查找表。
 * M4 实现对应 API-007（频道列表）与 API-035（标签列表），取 page_size=100 后
 * 仍按契约分页结构处理；站点切换不在 M2 范围内。
 */
export interface ContentCatalogRepository {
  listSites(): Promise<readonly SiteOption[]>
  listChannels(): Promise<readonly Channel[]>
  listTags(): Promise<readonly Tag[]>
}

export interface ContentCatalogSeed {
  readonly sites: readonly SiteOption[]
  readonly channels: readonly Channel[]
  readonly tags: readonly Tag[]
}

export function createMockCatalogRepository(seed: ContentCatalogSeed): ContentCatalogRepository {
  return {
    async listSites() {
      return seed.sites.map((site) => ({ ...site }))
    },
    async listChannels() {
      return seed.channels.map((channel) => ({ ...channel }))
    },
    async listTags() {
      return seed.tags.map((tag) => ({ ...tag }))
    },
  }
}

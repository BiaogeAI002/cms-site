import { createPublicApiSiteRepository, type ApiFetch } from './public-api-repository'
import type { SiteRepository } from './repository'
import { createSnapshotSiteRepository } from './snapshot-repository'
import { loadSnapshotBundle } from './snapshot'
import type { SiteSnapshotBundle } from './types'

export interface SiteDataSourceOptions {
  /** 测试或内部构建可显式传入快照，绕过构建期注入。 */
  readonly snapshot?: SiteSnapshotBundle
  /** 显式公开 API 地址；未提供时读取构建期注入的 `__CMS_PUBLIC_API_BASE_URL__`。 */
  readonly apiBaseUrl?: string
  readonly fetchImpl?: ApiFetch
}

/**
 * 数据来源选择：公开 API 可用时走 HTTP 仓储，否则读取构建期发布快照。
 * 页面层只依赖 SiteRepository，切换来源不需要改动渲染与 SEO 逻辑。
 */
export async function createSiteRepository(options: SiteDataSourceOptions = {}): Promise<SiteRepository> {
  const apiBaseUrl = options.apiBaseUrl ?? readInjectedApiBaseUrl()
  if (apiBaseUrl) {
    return createPublicApiSiteRepository({ apiBaseUrl, fetchImpl: options.fetchImpl })
  }
  return createSnapshotSiteRepository(options.snapshot ?? loadSnapshotBundle())
}

function readInjectedApiBaseUrl(): string | undefined {
  if (typeof __CMS_PUBLIC_API_BASE_URL__ !== 'string') return undefined
  const trimmed = __CMS_PUBLIC_API_BASE_URL__.trim()
  return trimmed.length > 0 ? trimmed : undefined
}

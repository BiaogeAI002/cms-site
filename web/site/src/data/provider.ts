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
 * 数据来源选择：整站 SSG 默认读取构建期发布快照（content.json），
 * 配置 `CMS_PUBLIC_API_BASE_URL` 时切换到 HTTP 仓储。
 *
 * 构建策略：后端公开端限流为 120 次/分钟，逐路由请求 API 构建大型站点会触发 429；
 * 因此整站构建以 content.json 快照为准，公开 API 模式标记为实验性，
 * 仅适用于小站点或动态/按需页面，不用于 500 页级整站 SSG。
 * API 模式的路由来自 sitemap，sitemap 已排除 noindex 内容，因此 noindex 页面/文章
 * 不会进入 SSG 路由；完整构建（含 noindex 页面）应使用 content.json 快照。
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

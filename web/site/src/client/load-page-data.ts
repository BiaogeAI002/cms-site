import { createNotFoundPageData, parsePageData } from '../data/page-data'
import type { PageRenderData } from '../pages/page-model'
import { normalizeRoutePath, pageDataUrlForRoute } from '../site-routing'

/** 客户端只依赖响应形状，便于单测注入假 fetch；真实实现由 entry-client 传入 window.fetch。 */
export interface PageDataResponse {
  readonly ok: boolean
  json(): Promise<unknown>
}

export type PageDataFetch = (url: string) => Promise<PageDataResponse>

/**
 * 客户端 hydration 取数边界。
 *
 * - 非法路径（大写、百分号编码、路径穿越等）直接渲染 404，不请求根 page-data；
 * - 请求失败、JSON 损坏或返回的 path 与当前路由不一致时同样渲染 404，
 *   防止静态托管 SPA fallback 把首页数据错配到其他 URL。
 */
export async function loadPageDataForPath(
  pathname: string,
  fetchImpl: PageDataFetch,
): Promise<PageRenderData> {
  const routePath = normalizeRoutePath(pathname)
  if (!routePath) return createNotFoundPageData(pathname)

  const url = pageDataUrlForRoute(routePath)

  try {
    const response = await fetchImpl(url)
    if (!response.ok) return createNotFoundPageData(routePath)
    const page = parsePageData(await response.json())
    if (!page || page.path !== routePath) return createNotFoundPageData(routePath)
    return page
  } catch {
    return createNotFoundPageData(routePath)
  }
}

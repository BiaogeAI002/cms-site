/** 站点内路径只允许契约 Path 的字符集；其他输入一律按 404 处理，避免路由歧义。 */
const ROUTE_PATTERN = /^\/[a-z0-9/_-]*$/

/**
 * 归一化浏览器或构建参数中的路径：去掉查询串/哈希、折叠重复斜杠、去掉尾部斜杠。
 * 含 `..`、反斜杠、百分号编码等非常规输入返回 undefined，由调用方渲染 404。
 */
export function normalizeRoutePath(rawPath: string): string | undefined {
  const withoutQuery = rawPath.split(/[?#]/, 1)[0] ?? ''
  if (withoutQuery.includes('\\')) return undefined

  const collapsed = withoutQuery.replace(/\/{2,}/g, '/')
  const withLeadingSlash = collapsed.startsWith('/') ? collapsed : `/${collapsed}`
  const trimmed = withLeadingSlash.length > 1 ? withLeadingSlash.replace(/\/+$/, '') : '/'
  if (trimmed.includes('..')) return undefined
  if (trimmed !== '/' && !ROUTE_PATTERN.test(trimmed)) return undefined

  return trimmed.length > 0 ? trimmed : '/'
}

/** 客户端 hydration 时按同源静态文件取当前页数据；每页一个 page-data.json。 */
export function pageDataUrl(pathname: string): string {
  const path = normalizeRoutePath(pathname) ?? '/'
  return path === '/' ? '/page-data.json' : `${path}/page-data.json`
}

/** 构建产物中的页面文件路径：/ → index.html，/about → about/index.html。 */
export function pageOutputPath(path: string): string {
  return path === '/' ? 'index.html' : `${path.replace(/^\//, '')}/index.html`
}

/**
 * 区块链接与图片地址的第一道前端防线。
 *
 * 规范只允许站内单斜杠相对路径与 https 地址；`javascript:`、`data:`、
 * 协议相对地址（`//host`）以及其他 scheme 都不能进入 href/src。
 * 服务端保存时仍会重新校验，这里负责让预览和历史数据也不会渲染出危险链接。
 */
const SITE_RELATIVE_PATTERN = /^\/(?!\/)/
const HTTPS_PATTERN = /^https:\/\//i
const BLOCKED_SCHEME_PATTERN = /^(?:javascript|data|vbscript|file):/i

export function isSafeHref(value: unknown): value is string {
  if (typeof value !== 'string') return false

  const trimmed = value.trim()
  if (trimmed.length === 0) return false
  if (BLOCKED_SCHEME_PATTERN.test(trimmed)) return false
  if (trimmed.startsWith('//')) return false

  return SITE_RELATIVE_PATTERN.test(trimmed) || HTTPS_PATTERN.test(trimmed)
}

/** 返回可直接绑定到 href 的安全地址；不安全时返回 undefined，由模板省略链接。 */
export function safeHref(value: unknown): string | undefined {
  return isSafeHref(value) ? value.trim() : undefined
}

/** 图片只允许站内路径与 https；data URI 即使类型是图片也不在白名单内。 */
export function safeImageSrc(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined

  const trimmed = value.trim()
  if (trimmed.length === 0) return undefined
  if (trimmed.startsWith('//')) return undefined

  return SITE_RELATIVE_PATTERN.test(trimmed) || HTTPS_PATTERN.test(trimmed) ? trimmed : undefined
}

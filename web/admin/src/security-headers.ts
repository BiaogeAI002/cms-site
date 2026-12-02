/**
 * 管理端静态托管安全基线（AC-SEC-19 / AC-SEC-20）。
 *
 * 管理端是纯静态 SPA：HTML 壳必须 no-store，避免发布后仍引用已删除的 chunk；
 * 带哈希资源可长期缓存；页面禁止被第三方站点嵌入，且只允许自身脚本执行。
 * 构建时把 CSP 注入 index.html 作为纵深防御；完整策略（含 frame-ancestors）
 * 仍需托管层响应头落地，见 web/README.md 的 Nginx/静态托管配置。
 */
export const ADMIN_CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  // Vue 的 :style 绑定与组件内联样式需要 style 属性；不允许内联 <script>。
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self'",
  // 管理 API 与页面同源；若部署到独立 API 域名，托管层策略需追加该 origin。
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  // meta 中的 frame-ancestors 会被浏览器忽略，托管层仍需输出同名响应头。
  "frame-ancestors 'none'",
].join('; ')

/** HSTS 只作用于 HTTPS 响应，且无法通过 meta 生效，必须由托管层输出。 */
export const ADMIN_STRICT_TRANSPORT_SECURITY = 'max-age=31536000; includeSubDomains'
/** 关闭管理端不需要的浏览器能力，降低被嵌入/脚本滥用时的攻击面。 */
export const ADMIN_PERMISSIONS_POLICY = 'camera=(), microphone=(), geolocation=(), payment=()'

/** 管理端 HTML 入口禁止缓存；API 响应的 no-store 由后端按 spec 10.1 设置。 */
export const ADMIN_HTML_CACHE_CONTROL = 'no-store'
/** Vite 产物带内容哈希，可安全长期缓存。 */
export const ADMIN_ASSET_CACHE_CONTROL = 'public, max-age=31536000, immutable'

function escapeAttribute(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('"', '&quot;')
}

/** 在构建产物 index.html 的 head 起始处注入 CSP meta；开发服务器不注入以免影响 HMR。 */
export function injectAdminSecurityMeta(html: string): string {
  const meta = `<meta http-equiv="Content-Security-Policy" content="${escapeAttribute(ADMIN_CONTENT_SECURITY_POLICY)}" />`
  if (html.includes('http-equiv="Content-Security-Policy"')) return html
  return html.replace(/<head(\s[^>]*)?>/i, (head) => `${head}\n    ${meta}`)
}

/**
 * 管理端静态托管安全基线（AC-SEC-19 / AC-SEC-20）。
 *
 * 管理端是纯静态 SPA：HTML 壳必须 no-store，避免发布后仍引用已删除的 chunk；
 * 带哈希资源可长期缓存；页面禁止被第三方站点嵌入，且只允许自身脚本执行。
 * 构建时把 CSP 注入 index.html 作为纵深防御；完整策略（含 frame-ancestors）
 * 仍需托管层响应头落地，见 web/README.md 的 Nginx/静态托管配置。
 */

/** 部署媒体域默认值；实际部署用 CMS_ADMIN_MEDIA_ORIGIN 覆盖（只取 origin）。 */
export const DEFAULT_ADMIN_MEDIA_ORIGIN = 'https://media.example.com'

/**
 * 解析管理端媒体域：
 * - 未配置时使用与部署模板一致的占位媒体域；
 * - 只接受 https 且不含用户名/密码，避免 HTTPS 管理端加载混合内容或在 origin 中夹带凭据；
 * - 带路径的配置取其 origin（CSP 的 img-src 只按来源匹配，不匹配路径）。
 *
 * origin 会原样拼进 CSP 的 img-src，必须按 hostname 白名单校验：URL 解析器允许
 * `https://cdn.example.com;frame-src` 与 `https://cdn.example.com%3Bscript-src`
 * 这类输入（后者的百分号编码会被解码成分号），直接取 origin 会把
 * `;frame-src`/`;script-src` 注入为新的 CSP 指令；通配符与逗号同理。
 */
const ADMIN_MEDIA_HOSTNAME_PATTERN =
  /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$|^\[[0-9a-f:.]+\]$/i
/** origin 中不允许出现空白、通配符、CSP 分隔符、百分号编码残余或引号/括号。 */
const ADMIN_MEDIA_FORBIDDEN_ORIGIN_CHARS = /[\s*;,%\\"'`(){}|^<>@]/

export function resolveAdminMediaOrigin(configured?: string): string {
  const value = configured?.trim()
  if (!value) return DEFAULT_ADMIN_MEDIA_ORIGIN

  let url: URL
  try {
    url = new URL(value)
  } catch {
    throw new Error(`CMS_ADMIN_MEDIA_ORIGIN 不是合法 URL：${value}`)
  }
  if (url.protocol !== 'https:') {
    throw new Error(`CMS_ADMIN_MEDIA_ORIGIN 必须是 https origin：${value}`)
  }
  if (url.username !== '' || url.password !== '') {
    throw new Error(`CMS_ADMIN_MEDIA_ORIGIN 不能包含用户名或密码：${value}`)
  }
  if (
    !ADMIN_MEDIA_HOSTNAME_PATTERN.test(url.hostname) ||
    ADMIN_MEDIA_FORBIDDEN_ORIGIN_CHARS.test(url.origin)
  ) {
    throw new Error(`CMS_ADMIN_MEDIA_ORIGIN 不是合法的 https origin：${value}`)
  }
  return url.origin
}

/** 构建时生效的媒体域；构建产物的 meta 与 _headers 都使用该值。 */
export const ADMIN_MEDIA_ORIGIN = resolveAdminMediaOrigin(process.env.CMS_ADMIN_MEDIA_ORIGIN)

/**
 * 显式媒体域：媒体库、选图弹窗与文章封面渲染后端按 media_base_url 返回的图片，
 * 生产部署必须放行实际媒体域；未配置时使用 DEFAULT_ADMIN_MEDIA_ORIGIN。
 *
 * 本地预览例外：媒体库上传后在当前会话用 object URL 展示缩略图
 * （MediaLibraryView / MediaPickerDialog / ArticleEditorView 共用 media.url），
 * 当前实现使用 blob:，data: 作为同类本地预览例外一并保留，需安全复核确认。
 * 不得在此基础上再放开 https:、* 或域名通配；新增图片来源必须在 mediaOrigin 中显式配置。
 */
export function buildAdminContentSecurityPolicy(mediaOrigin: string): string {
  return [
    "default-src 'self'",
    "script-src 'self'",
    // Vue 的 :style 绑定与组件内联样式需要 style 属性；不允许内联 <script>。
    "style-src 'self' 'unsafe-inline'",
    `img-src 'self' ${mediaOrigin} data: blob:`,
    "font-src 'self'",
    // 管理 API 与页面同源；若部署到独立 API 域名，托管层策略需追加该 origin。
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    // meta 中的 frame-ancestors 会被浏览器忽略，托管层仍需输出同名响应头。
    "frame-ancestors 'none'",
  ].join('; ')
}

/** 实际构建使用的策略；README/Nginx 示例记录默认媒体域的等价策略。 */
export const ADMIN_CONTENT_SECURITY_POLICY = buildAdminContentSecurityPolicy(ADMIN_MEDIA_ORIGIN)
/** 未配置媒体域时的策略，用于校验仓库内的部署示例没有落后于默认值。 */
export const DEFAULT_ADMIN_CONTENT_SECURITY_POLICY = buildAdminContentSecurityPolicy(
  DEFAULT_ADMIN_MEDIA_ORIGIN,
)

/** HSTS 只作用于 HTTPS 响应，且无法通过 meta 生效，必须由托管层输出。 */
export const ADMIN_STRICT_TRANSPORT_SECURITY = 'max-age=31536000; includeSubDomains'
/** 关闭管理端不需要的浏览器能力，降低被嵌入/脚本滥用时的攻击面。 */
export const ADMIN_PERMISSIONS_POLICY = 'camera=(), microphone=(), geolocation=(), payment=()'

/** 管理端 HTML 入口禁止缓存；API 响应的 no-store 由后端按 spec 10.1 设置。 */
export const ADMIN_HTML_CACHE_CONTROL = 'no-store'
/** Vite 产物带内容哈希，可安全长期缓存。 */
export const ADMIN_ASSET_CACHE_CONTROL = 'public, max-age=31536000, immutable'

/** 只能由响应头生效的安全基线；meta 只承载 CSP，其余头不会因为注入 meta 而生效。 */
const ADMIN_RESPONSE_SECURITY_HEADERS = [
  'X-Content-Type-Options: nosniff',
  'Referrer-Policy: strict-origin-when-cross-origin',
  'X-Frame-Options: DENY',
  `Strict-Transport-Security: ${ADMIN_STRICT_TRANSPORT_SECURITY}`,
  `Permissions-Policy: ${ADMIN_PERMISSIONS_POLICY}`,
  `Content-Security-Policy: ${ADMIN_CONTENT_SECURITY_POLICY}`,
] as const

/**
 * 生成静态托管的 `_headers`（Netlify / Cloudflare Pages）。
 * 与构建期 meta 共用同一 CSP 常量，避免响应头与 meta 各自维护导致策略漂移；
 * frame-ancestors/HSTS/Permissions-Policy 只能由该文件的响应头承载。
 */
export function renderAdminHeadersFile(): string {
  return [
    '# 静态托管（Netlify / Cloudflare Pages）安全与缓存基线；Nginx 配置见 web/README.md。',
    '# 由 admin/src/security-headers.ts 生成，勿手工编辑。',
    ...renderHeaderRule('/*', ADMIN_HTML_CACHE_CONTROL),
    ...renderHeaderRule('/assets/*', ADMIN_ASSET_CACHE_CONTROL),
    '',
  ].join('\n')
}

/** 每个规则块都重复全套安全头：托管层不会把 /* 的响应头自动继承给 /assets/*。 */
function renderHeaderRule(pathPattern: string, cacheControl: string): string[] {
  return [
    pathPattern,
    `  Cache-Control: ${cacheControl}`,
    ...ADMIN_RESPONSE_SECURITY_HEADERS.map((header) => `  ${header}`),
  ]
}

function escapeAttribute(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('"', '&quot;')
}

/** 在构建产物 index.html 的 head 起始处注入 CSP meta；开发服务器不注入以免影响 HMR。 */
export function injectAdminSecurityMeta(html: string): string {
  const meta = `<meta http-equiv="Content-Security-Policy" content="${escapeAttribute(ADMIN_CONTENT_SECURITY_POLICY)}" />`
  if (html.includes('http-equiv="Content-Security-Policy"')) return html
  return html.replace(/<head(\s[^>]*)?>/i, (head) => `${head}\n    ${meta}`)
}

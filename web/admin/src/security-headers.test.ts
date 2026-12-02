// @vitest-environment node
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
  ADMIN_ASSET_CACHE_CONTROL,
  ADMIN_CONTENT_SECURITY_POLICY,
  ADMIN_HTML_CACHE_CONTROL,
  ADMIN_MEDIA_ORIGIN,
  ADMIN_PERMISSIONS_POLICY,
  ADMIN_STRICT_TRANSPORT_SECURITY,
  DEFAULT_ADMIN_CONTENT_SECURITY_POLICY,
  DEFAULT_ADMIN_MEDIA_ORIGIN,
  injectAdminSecurityMeta,
  renderAdminHeadersFile,
  resolveAdminMediaOrigin,
} from './security-headers'

const adminDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
/** 静态 _headers 改为构建生成；仓库里再出现副本会形成第二份策略来源。 */
const legacyHeadersPath = path.join(adminDir, 'public/_headers')
const readmePath = path.join(adminDir, '../README.md')

/** 每个托管 location / 规则块都必须出现的安全响应头，避免 add_header 不继承导致缺口。 */
const REQUIRED_HEADERS = [
  'X-Content-Type-Options: nosniff',
  'Referrer-Policy: strict-origin-when-cross-origin',
  'X-Frame-Options: DENY',
  `Strict-Transport-Security: ${ADMIN_STRICT_TRANSPORT_SECURITY}`,
  `Permissions-Policy: ${ADMIN_PERMISSIONS_POLICY}`,
  `Content-Security-Policy: ${ADMIN_CONTENT_SECURITY_POLICY}`,
]
const REQUIRED_HEADER_NAMES = [
  'X-Content-Type-Options',
  'Referrer-Policy',
  'X-Frame-Options',
  'Strict-Transport-Security',
  'Permissions-Policy',
  'Content-Security-Policy',
]

function directive(policy: string, name: string): string | undefined {
  return new RegExp(`(?:^|;\\s*)${name} ([^;]+)`).exec(policy)?.[1]
}

/** 从注入后的 index.html 还原 meta 中的 CSP 原文，用于和响应头常量逐字比较。 */
function metaCsp(html: string): string {
  const match = /<meta http-equiv="Content-Security-Policy" content="([^"]*)" \/>/.exec(html)
  expect(match, 'index.html 缺少 CSP meta').not.toBeNull()
  return match![1]!.replaceAll('&quot;', '"').replaceAll('&amp;', '&')
}

function readmeNginxSnippet(): string {
  const readme = readFileSync(readmePath, 'utf8')
  const nginx = /```nginx\n([\s\S]*?)```/.exec(readme)?.[1]
  expect(nginx, 'README 缺少 nginx 示例').toBeDefined()
  return nginx!
}

describe('AC-SEC-19 管理端 CSP 与安全响应头', () => {
  it('策略禁止对象嵌入、内联脚本与框架嵌入，且不含 unsafe-eval', () => {
    expect(ADMIN_CONTENT_SECURITY_POLICY).toContain("default-src 'self'")
    expect(directive(ADMIN_CONTENT_SECURITY_POLICY, 'script-src')).toBe("'self'")
    expect(ADMIN_CONTENT_SECURITY_POLICY).toContain("object-src 'none'")
    expect(ADMIN_CONTENT_SECURITY_POLICY).toContain("base-uri 'self'")
    expect(ADMIN_CONTENT_SECURITY_POLICY).toContain("frame-ancestors 'none'")
    expect(ADMIN_CONTENT_SECURITY_POLICY).not.toContain('unsafe-eval')
    expect(ADMIN_CONTENT_SECURITY_POLICY).not.toContain('*')
  })

  it('img-src 含显式媒体域，data:/blob: 仅作为本地预览例外', () => {
    const imgSrc = directive(ADMIN_CONTENT_SECURITY_POLICY, 'img-src')
    expect(imgSrc).toBe(`'self' ${ADMIN_MEDIA_ORIGIN} data: blob:`)
    expect(ADMIN_MEDIA_ORIGIN).toMatch(/^https:\/\/[^/]+$/)

    // 媒体域必须显式列出，不能退化成 https: 通配。
    expect(imgSrc).toContain(ADMIN_MEDIA_ORIGIN)
    expect(imgSrc).not.toMatch(/(?:^|\s)https:(?:\s|$)/)
    expect(imgSrc).not.toContain('*')

    // data:/blob: 只允许出现在 img-src 的本地预览例外里，不能被复制到其他指令。
    expect(ADMIN_CONTENT_SECURITY_POLICY.match(/data:/g)).toHaveLength(1)
    expect(ADMIN_CONTENT_SECURITY_POLICY.match(/blob:/g)).toHaveLength(1)
  })

  it('CSP 使用显式媒体域，script-src 无 unsafe，响应头含 payment=() 与 XFO DENY', () => {
    const scriptSrc = directive(ADMIN_CONTENT_SECURITY_POLICY, 'script-src')
    expect(scriptSrc).not.toContain('unsafe-inline')
    expect(scriptSrc).not.toContain('unsafe-eval')

    expect(ADMIN_PERMISSIONS_POLICY).toContain('payment=()')
    const headers = renderAdminHeadersFile()
    expect(headers).toContain('X-Frame-Options: DENY')
    expect(headers).toContain(`Permissions-Policy: ${ADMIN_PERMISSIONS_POLICY}`)
    expect(headers).toContain(`img-src 'self' ${ADMIN_MEDIA_ORIGIN} data: blob:`)
  })

  it('构建期 meta 与响应头共用同一份 CSP，meta 只承载 CSP', () => {
    const injected = injectAdminSecurityMeta('<html><head></head><body></body></html>')
    // 浏览器会同时执行 meta 与响应头两份 CSP（取交集），内容必须逐字一致。
    expect(metaCsp(injected)).toBe(ADMIN_CONTENT_SECURITY_POLICY)

    // meta 只能承载 CSP；HSTS/Permissions-Policy 必须由托管层输出，不能假装已覆盖。
    expect(injected).not.toContain('Strict-Transport-Security')
    expect(injected).not.toContain('Permissions-Policy')
  })

  it('构建期注入 CSP meta，开发模板保持无 CSP', () => {
    const html = '<!doctype html><html><head><title>CMS 管理端</title></head><body></body></html>'
    const injected = injectAdminSecurityMeta(html)

    expect(injected).toContain('http-equiv="Content-Security-Policy"')
    expect(injected).toContain(`img-src 'self' ${ADMIN_MEDIA_ORIGIN} data: blob:`)
    expect(injected.indexOf('Content-Security-Policy')).toBeLessThan(injected.indexOf('<title>'))

    // 重复注入时保持幂等，避免构建链重复处理。
    expect(injectAdminSecurityMeta(injected)).toBe(injected)

    const template = readFileSync(path.join(adminDir, 'index.html'), 'utf8')
    expect(template).not.toContain('Content-Security-Policy')
    expect(template).toContain('<meta name="robots" content="noindex" />')
  })

  it('构建生成的 _headers 在 /* 与 /assets/* 都输出全套安全头，且不再提交静态副本', () => {
    const headers = renderAdminHeadersFile()
    const [rootBlock, assetBlock] = headers.split('/assets/*')

    for (const required of REQUIRED_HEADERS) {
      expect(rootBlock, `/* 缺少 ${required}`).toContain(required)
      expect(assetBlock, `/assets/* 缺少 ${required}`).toContain(required)
    }
    expect(rootBlock).toContain(`Cache-Control: ${ADMIN_HTML_CACHE_CONTROL}`)
    expect(assetBlock).toContain(`Cache-Control: ${ADMIN_ASSET_CACHE_CONTROL}`)
    // 响应头与构建期 meta 必须逐字一致，否则浏览器取交集后可能拦截管理端功能。
    expect(rootBlock).toContain(`Content-Security-Policy: ${ADMIN_CONTENT_SECURITY_POLICY}`)
    expect(assetBlock).toContain(`Content-Security-Policy: ${ADMIN_CONTENT_SECURITY_POLICY}`)
    expect(headers).toContain(`img-src 'self' ${ADMIN_MEDIA_ORIGIN} data: blob:`)
    expect(headers).toContain('X-Frame-Options: DENY')
    expect(headers).toContain('payment=()')

    // 静态 _headers 已改为构建生成，仓库里保留副本会形成第二份策略来源。
    expect(existsSync(legacyHeadersPath)).toBe(false)
  })

  it('README Nginx 示例与默认 CSP 逐字一致，并在两个 location 复用完整安全头', () => {
    const snippet = readmeNginxSnippet()
    const [includeSnippet, indexLocation = '', assetsLocation = ''] = snippet.split(
      /location = \/admin\/index\.html|location \/admin\/assets\//,
    )
    // 片段本身必须包含全套头（nginx 的 add_header 语法不是 `Name: value` 形式）。
    for (const name of REQUIRED_HEADER_NAMES) {
      expect(includeSnippet, `nginx include 片段缺少 ${name}`).toContain(`add_header ${name} `)
    }
    expect(includeSnippet).toContain(`"${ADMIN_STRICT_TRANSPORT_SECURITY}"`)
    expect(includeSnippet).toContain(`"${ADMIN_PERMISSIONS_POLICY}"`)
    // 部署示例记录默认媒体域；构建可用 CMS_ADMIN_MEDIA_ORIGIN 覆盖，但两侧必须同步生成。
    expect(includeSnippet).toContain(
      `add_header Content-Security-Policy "${DEFAULT_ADMIN_CONTENT_SECURITY_POLICY}" always;`,
    )
    const nginxCsp = /add_header Content-Security-Policy "([^"]+)" always;/.exec(includeSnippet ?? '')?.[1]
    expect(nginxCsp).toBe(DEFAULT_ADMIN_CONTENT_SECURITY_POLICY)
    const nginxImgSrc = directive(nginxCsp!, 'img-src')
    expect(nginxImgSrc).toBe(`'self' ${DEFAULT_ADMIN_MEDIA_ORIGIN} data: blob:`)
    expect(nginxImgSrc).not.toMatch(/(?:^|\s)https:(?:\s|$)/)
    expect(nginxImgSrc).not.toContain('*')
    // add_header 不继承：两个 location 都必须显式 include 该片段。
    expect(indexLocation).toContain('include /etc/nginx/snippets/cms-admin-security-headers.conf')
    expect(assetsLocation).toContain('include /etc/nginx/snippets/cms-admin-security-headers.conf')
    expect(assetsLocation).toContain(`Cache-Control "${ADMIN_ASSET_CACHE_CONTROL}"`)
  })

  it('README 记录 CSP 来源优先级，并说明 meta 无法承载的指令', () => {
    const readme = readFileSync(readmePath, 'utf8')
    const section = readme.split('### CSP 来源与优先级')[1]?.split(/\n## /)[0]
    expect(section, 'README 缺少 CSP 来源优先级说明').toBeDefined()

    // 响应头是权威来源，meta 是纵深防御；两份策略按交集执行。
    expect(section).toContain('权威来源')
    expect(section).toContain('纵深防御')
    expect(section).toContain('取交集')
    // frame-ancestors/HSTS/Permissions-Policy 只能由托管层响应头生效。
    expect(section).toContain('frame-ancestors')
    expect(section).toContain('会被浏览器忽略')
    expect(section).toContain('HSTS')
    expect(section).toContain('Permissions-Policy')
    expect(section).toContain('只能由托管层输出')
  })
})

describe('管理端媒体域配置', () => {
  it('未配置时使用部署示例媒体域', () => {
    expect(resolveAdminMediaOrigin(undefined)).toBe(DEFAULT_ADMIN_MEDIA_ORIGIN)
    expect(resolveAdminMediaOrigin('   ')).toBe(DEFAULT_ADMIN_MEDIA_ORIGIN)
    expect(DEFAULT_ADMIN_CONTENT_SECURITY_POLICY).toContain(
      `img-src 'self' ${DEFAULT_ADMIN_MEDIA_ORIGIN} data: blob:`,
    )
  })

  it('只取配置的 origin，兼容带路径、端口与 IPv6 字面量', () => {
    expect(resolveAdminMediaOrigin('https://cdn.example.com/media')).toBe('https://cdn.example.com')
    expect(resolveAdminMediaOrigin('https://cdn.example.com/')).toBe('https://cdn.example.com')
    expect(resolveAdminMediaOrigin('https://cdn.example.com:8443/media')).toBe(
      'https://cdn.example.com:8443',
    )
    expect(resolveAdminMediaOrigin('https://[::1]:8443/media')).toBe('https://[::1]:8443')
    expect(resolveAdminMediaOrigin('https://localhost:8443')).toBe('https://localhost:8443')
  })

  it('拒绝通配、CSP 分隔符与百分号编码，避免向 img-src 注入新指令', () => {
    const invalidOrigins = [
      'https://*.example.com',
      'https://cdn.example.com;frame-src',
      'https://cdn.example.com,evil.example.com',
      'https://cdn.example.com%3Bscript-src',
      'https://cdn.example.com%2Cevil.example.com',
      'https://cdn.exa mple.com',
    ]
    for (const invalid of invalidOrigins) {
      expect(() => resolveAdminMediaOrigin(invalid), invalid).toThrow(
        /合法的 https origin|不是合法 URL/,
      )
    }
  })

  it('拒绝带用户名或密码的 origin', () => {
    expect(() => resolveAdminMediaOrigin('https://user:pass@cdn.example.com')).toThrow(
      /用户名或密码/,
    )
    expect(() => resolveAdminMediaOrigin('https://user@cdn.example.com')).toThrow(/用户名或密码/)
  })

  it('拒绝非 HTTPS 或非法 URL，避免构建产物放行混合内容', () => {
    expect(() => resolveAdminMediaOrigin('http://cdn.example.com')).toThrow(/https/)
    expect(() => resolveAdminMediaOrigin('ftp://cdn.example.com')).toThrow(/https/)
    expect(() => resolveAdminMediaOrigin('javascript:alert(1)')).toThrow(/https/)
    expect(() => resolveAdminMediaOrigin('https://')).toThrow(/合法 URL/)
    expect(() => resolveAdminMediaOrigin('not a url')).toThrow(/合法 URL/)
  })
})

describe('AC-SEC-20 管理端缓存策略', () => {
  it('HTML 入口 no-store，哈希资源长期不可变缓存', () => {
    expect(ADMIN_HTML_CACHE_CONTROL).toBe('no-store')
    expect(ADMIN_ASSET_CACHE_CONTROL).toContain('immutable')

    const headers = renderAdminHeadersFile()
    const [rootBlock, assetBlock] = headers.split('/assets/*')

    expect(rootBlock).toContain(`Cache-Control: ${ADMIN_HTML_CACHE_CONTROL}`)
    expect(assetBlock).toContain(`Cache-Control: ${ADMIN_ASSET_CACHE_CONTROL}`)
  })
})

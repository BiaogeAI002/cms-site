// @vitest-environment node
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
  ADMIN_ASSET_CACHE_CONTROL,
  ADMIN_CONTENT_SECURITY_POLICY,
  ADMIN_HTML_CACHE_CONTROL,
  ADMIN_PERMISSIONS_POLICY,
  ADMIN_STRICT_TRANSPORT_SECURITY,
  injectAdminSecurityMeta,
} from './security-headers'

const adminDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const headersPath = path.join(adminDir, 'public/_headers')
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

describe('AC-SEC-19 管理端 CSP 与安全响应头', () => {
  it('策略禁止对象嵌入、内联脚本与框架嵌入，且不含 unsafe-eval', () => {
    expect(ADMIN_CONTENT_SECURITY_POLICY).toContain("default-src 'self'")
    expect(ADMIN_CONTENT_SECURITY_POLICY).toContain("script-src 'self'")
    expect(ADMIN_CONTENT_SECURITY_POLICY).toContain("object-src 'none'")
    expect(ADMIN_CONTENT_SECURITY_POLICY).toContain("base-uri 'self'")
    expect(ADMIN_CONTENT_SECURITY_POLICY).toContain("frame-ancestors 'none'")
    expect(ADMIN_CONTENT_SECURITY_POLICY).not.toContain('unsafe-eval')
    expect(ADMIN_CONTENT_SECURITY_POLICY).not.toContain('*')
  })

  it('HSTS 与 Permissions-Policy 基线不为空且只通过响应头生效', () => {
    expect(ADMIN_STRICT_TRANSPORT_SECURITY).toBe('max-age=31536000; includeSubDomains')
    expect(ADMIN_PERMISSIONS_POLICY).toBe(
      'camera=(), microphone=(), geolocation=(), payment=()',
    )

    const injected = injectAdminSecurityMeta('<html><head></head><body></body></html>')
    // meta 只能承载 CSP；HSTS/Permissions-Policy 必须由托管层输出，不能假装已覆盖。
    expect(injected).not.toContain('Strict-Transport-Security')
    expect(injected).not.toContain('Permissions-Policy')
  })

  it('构建期注入 CSP meta，开发模板保持无 CSP', () => {
    const html = '<!doctype html><html><head><title>CMS 管理端</title></head><body></body></html>'
    const injected = injectAdminSecurityMeta(html)

    expect(injected).toContain('http-equiv="Content-Security-Policy"')
    expect(injected).toContain("script-src 'self'")
    expect(injected.indexOf('Content-Security-Policy')).toBeLessThan(injected.indexOf('<title>'))

    // 重复注入时保持幂等，避免构建链重复处理。
    expect(injectAdminSecurityMeta(injected)).toBe(injected)

    const template = readFileSync(path.join(adminDir, 'index.html'), 'utf8')
    expect(template).not.toContain('Content-Security-Policy')
    expect(template).toContain('<meta name="robots" content="noindex" />')
  })

  it('静态托管 _headers 在 /* 与 /assets/* 都输出全套安全头', () => {
    const headers = readFileSync(headersPath, 'utf8')
    const [rootBlock, assetBlock] = headers.split('/assets/*')

    for (const required of REQUIRED_HEADERS) {
      expect(rootBlock, `/* 缺少 ${required}`).toContain(required)
      expect(assetBlock, `/assets/* 缺少 ${required}`).toContain(required)
    }
  })

  it('README Nginx 示例在 assets location 复用完整安全头 include', () => {
    const readme = readFileSync(readmePath, 'utf8')
    const nginx = /```nginx\n([\s\S]*?)```/.exec(readme)?.[1]
    expect(nginx, 'README 缺少 nginx 示例').toBeDefined()

    const [snippet, indexLocation = '', assetsLocation = ''] = nginx!.split(
      /location = \/admin\/index\.html|location \/admin\/assets\//,
    )
    // 片段本身必须包含全套头（nginx 的 add_header 语法不是 `Name: value` 形式）。
    for (const name of REQUIRED_HEADER_NAMES) {
      expect(snippet, `nginx include 片段缺少 ${name}`).toContain(`add_header ${name} `)
    }
    expect(snippet).toContain(`"${ADMIN_STRICT_TRANSPORT_SECURITY}"`)
    expect(snippet).toContain(`"${ADMIN_PERMISSIONS_POLICY}"`)
    // add_header 不继承：两个 location 都必须显式 include 该片段。
    expect(indexLocation).toContain('include /etc/nginx/snippets/cms-admin-security-headers.conf')
    expect(assetsLocation).toContain('include /etc/nginx/snippets/cms-admin-security-headers.conf')
    expect(assetsLocation).toContain(`Cache-Control "${ADMIN_ASSET_CACHE_CONTROL}"`)
  })
})

describe('AC-SEC-20 管理端缓存策略', () => {
  it('HTML 入口 no-store，哈希资源长期不可变缓存', () => {
    expect(ADMIN_HTML_CACHE_CONTROL).toBe('no-store')
    expect(ADMIN_ASSET_CACHE_CONTROL).toContain('immutable')

    const headers = readFileSync(headersPath, 'utf8')
    const [rootBlock, assetBlock] = headers.split('/assets/*')

    expect(rootBlock).toContain(`Cache-Control: ${ADMIN_HTML_CACHE_CONTROL}`)
    expect(assetBlock).toContain(`Cache-Control: ${ADMIN_ASSET_CACHE_CONTROL}`)
  })
})

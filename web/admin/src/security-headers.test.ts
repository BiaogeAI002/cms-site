// @vitest-environment node
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
  ADMIN_ASSET_CACHE_CONTROL,
  ADMIN_CONTENT_SECURITY_POLICY,
  ADMIN_HTML_CACHE_CONTROL,
  injectAdminSecurityMeta,
} from './security-headers'

const adminDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const headersPath = path.join(adminDir, 'public/_headers')

describe('AC-SEC-19 管理端 CSP', () => {
  it('策略禁止对象嵌入、内联脚本与框架嵌入，且不含 unsafe-eval', () => {
    expect(ADMIN_CONTENT_SECURITY_POLICY).toContain("default-src 'self'")
    expect(ADMIN_CONTENT_SECURITY_POLICY).toContain("script-src 'self'")
    expect(ADMIN_CONTENT_SECURITY_POLICY).toContain("object-src 'none'")
    expect(ADMIN_CONTENT_SECURITY_POLICY).toContain("base-uri 'self'")
    expect(ADMIN_CONTENT_SECURITY_POLICY).toContain("frame-ancestors 'none'")
    expect(ADMIN_CONTENT_SECURITY_POLICY).not.toContain('unsafe-eval')
    expect(ADMIN_CONTENT_SECURITY_POLICY).not.toContain('*')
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

  it('静态托管 _headers 与代码常量一致', () => {
    const headers = readFileSync(headersPath, 'utf8')

    expect(headers).toContain(`Content-Security-Policy: ${ADMIN_CONTENT_SECURITY_POLICY}`)
    expect(headers).toContain('X-Frame-Options: DENY')
    expect(headers).toContain('X-Content-Type-Options: nosniff')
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

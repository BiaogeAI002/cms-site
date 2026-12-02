import { describe, expect, it } from 'vitest'
import { isSafeHref, safeHref, safeImageSrc } from '../safe-url'

describe('链接与图片地址白名单', () => {
  it('允许站内单斜杠路径与 https 地址', () => {
    expect(isSafeHref('/about')).toBe(true)
    expect(isSafeHref('/')).toBe(true)
    expect(isSafeHref('https://example.com/page')).toBe(true)
    expect(safeHref('  /contact  ')).toBe('/contact')
  })

  it('拒绝脚本、data、协议相对地址与空值', () => {
    for (const value of [
      'javascript:alert(1)',
      'JavaScript:alert(1)',
      'data:text/html;base64,abc',
      'vbscript:msgbox(1)',
      'file:///etc/passwd',
      '//evil.example.com',
      'http://example.com',
      'mailto:hi@example.com',
      'relative/path',
      '',
      '   ',
      42,
      null,
    ]) {
      expect(isSafeHref(value)).toBe(false)
      expect(safeHref(value)).toBeUndefined()
    }
  })

  it('图片地址只接受站内路径与 https', () => {
    expect(safeImageSrc('/media/hero.png')).toBe('/media/hero.png')
    expect(safeImageSrc('https://cdn.example.com/hero.webp')).toBe(
      'https://cdn.example.com/hero.webp',
    )
    expect(safeImageSrc('data:image/svg+xml;base64,abc')).toBeUndefined()
    expect(safeImageSrc('//cdn.example.com/hero.png')).toBeUndefined()
    expect(safeImageSrc('javascript:alert(1)')).toBeUndefined()
    expect(safeImageSrc('')).toBeUndefined()
  })
})

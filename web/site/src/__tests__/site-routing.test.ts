import { describe, expect, it } from 'vitest'
import { normalizeRoutePath, pageDataUrl, pageDataUrlForRoute, pageOutputPath } from '../site-routing'

describe('路由归一化', () => {
  it.each([
    ['/', '/'],
    ['', '/'],
    ['about', '/about'],
    ['/about/', '/about'],
    ['//about//team', '/about/team'],
    ['/about?ref=1', '/about'],
    ['/about#top', '/about'],
  ])('%s → %s', (input, expected) => {
    expect(normalizeRoutePath(input)).toBe(expected)
  })

  it.each([
    ['/About', '大写路径不属于契约字符集'],
    ['/about/../admin', '路径穿越'],
    ['https://evil.example.com', '绝对地址'],
    ['/about\\..\\admin', '反斜杠'],
    ['/articles/%2e%2e', '百分号编码'],
  ])('拒绝非常规输入：%s', (input) => {
    expect(normalizeRoutePath(input)).toBeUndefined()
  })

  it('按路由生成 page-data 地址，非法路径不回退首页数据', () => {
    expect(pageDataUrl('/')).toBe('/page-data.json')
    expect(pageDataUrl('/about')).toBe('/about/page-data.json')
    expect(pageDataUrl('/articles/a/')).toBe('/articles/a/page-data.json')
    expect(pageDataUrl('/bad path')).toBeUndefined()
    expect(pageDataUrl('/Bad')).toBeUndefined()
    expect(pageDataUrl('/articles/%2e%2e')).toBeUndefined()
    expect(pageDataUrl('https://evil.example.com')).toBeUndefined()
    expect(pageDataUrlForRoute('/')).toBe('/page-data.json')
    expect(pageDataUrlForRoute('/about')).toBe('/about/page-data.json')
  })

  it('按路由生成静态文件路径', () => {
    expect(pageOutputPath('/')).toBe('index.html')
    expect(pageOutputPath('/about')).toBe('about/index.html')
  })
})

import { afterEach, describe, expect, it } from 'vitest'
import fixture from '../../fixtures/demo-release.json'
import { parseSnapshotBundle } from '../data/snapshot'
import type { SiteConfig } from '../data/types'
import {
  resolveAbsoluteUrl,
  resolveBaseUrl,
  resolveSeo,
  SeoConfigError,
  truncateAtWordBoundary,
} from '../seo/metadata'

const site: SiteConfig = parseSnapshotBundle(fixture).site

afterEach(() => {
  delete (globalThis as Record<string, unknown>).__CMS_SITE_BASE_URL__
})

describe('站点 base URL', () => {
  it('默认由站点 domain 推导 https 地址', () => {
    expect(resolveBaseUrl(site)).toBe('https://cms.example.com')
  })

  it('部署覆盖项优先并去掉尾部斜杠', () => {
    ;(globalThis as Record<string, unknown>).__CMS_SITE_BASE_URL__ = ' https://www.example.com/ '
    expect(resolveBaseUrl(site)).toBe('https://www.example.com')
  })

  it.each(['ftp://example.com', 'example.com', 'javascript:alert(1)'])(
    '拒绝非法覆盖项：%s',
    (value) => {
      ;(globalThis as Record<string, unknown>).__CMS_SITE_BASE_URL__ = value
      expect(() => resolveBaseUrl(site)).toThrow(SeoConfigError)
    },
  )
})

describe('SEO 元数据解析', () => {
  it('优先使用显式 title/description 并回退到 title_suffix 与默认描述', () => {
    const explicit = resolveSeo({
      site,
      path: '/about',
      contentTitle: '关于澄明科技',
      seo: { noindex: false, title: '团队介绍', description: '了解团队。' },
    })
    expect(explicit.title).toBe('团队介绍')
    expect(explicit.description).toBe('了解团队。')

    const fallback = resolveSeo({ site, path: '/about', contentTitle: '关于澄明科技' })
    expect(fallback.title).toBe('关于澄明科技 | 澄明科技')
    expect(fallback.description).toBe(site.seoDefaults.default_description)
  })

  it('文章摘要优先于默认描述', () => {
    const seo = resolveSeo({
      site,
      path: '/articles/a',
      contentTitle: '文章',
      summary: '文章摘要',
    })
    expect(seo.description).toBe('文章摘要')
  })

  it('title 超过 70 字符按边界截断，description 超过 300 字符截断', () => {
    const chinese = resolveSeo({
      site,
      path: '/a',
      contentTitle: '一'.repeat(120),
      seo: { noindex: false, title: '长'.repeat(120) },
    })
    expect(chinese.title).toHaveLength(70)

    const english = truncateAtWordBoundary('word '.repeat(40), 70)
    expect(english.length).toBeLessThanOrEqual(70)
    expect(english.endsWith('word')).toBe(true)

    const description = resolveSeo({
      site,
      path: '/a',
      contentTitle: '标题',
      seo: { noindex: false, description: 'd'.repeat(400) },
    })
    expect(description.description).toHaveLength(300)
  })

  it('canonical 使用显式绝对地址或 base URL + 路径，非法值回退', () => {
    expect(
      resolveSeo({
        site,
        path: '/about',
        contentTitle: '关于',
        seo: { noindex: false, canonical_url: 'https://other.example.com/about-us' },
      }).canonicalUrl,
    ).toBe('https://other.example.com/about-us')

    expect(
      resolveSeo({
        site,
        path: '/about',
        contentTitle: '关于',
        seo: { noindex: false, canonical_url: 'javascript:alert(1)' },
      }).canonicalUrl,
    ).toBe('https://cms.example.com/about')

    expect(resolveSeo({ site, path: '/', contentTitle: '首页' }).canonicalUrl).toBe(
      'https://cms.example.com/',
    )
  })

  it('canonical 去掉查询串与哈希，保持绝对地址', () => {
    const seo = resolveSeo({
      site,
      path: '/about',
      contentTitle: '关于',
      seo: {
        noindex: false,
        canonical_url: 'https://other.example.com/about-us?utm_source=news#top',
      },
    })

    expect(seo.canonicalUrl).toBe('https://other.example.com/about-us')
    expect(seo.canonicalUrl).not.toContain('?')
    expect(seo.canonicalUrl).not.toContain('#')
  })

  it('OG 图片按 seo → 封面 → 默认图回退，并补全站内相对地址', () => {
    expect(
      resolveSeo({
        site,
        path: '/a',
        contentTitle: '文章',
        seo: { noindex: false, og_image_url: 'https://cdn.example.com/a.png' },
        coverUrl: 'https://cdn.example.com/cover.png',
      }).ogImageUrl,
    ).toBe('https://cdn.example.com/a.png')

    expect(
      resolveSeo({
        site,
        path: '/a',
        contentTitle: '文章',
        seo: { noindex: false, og_image_url: 'javascript:alert(1)' },
        coverUrl: '/media/cover.png',
      }).ogImageUrl,
    ).toBe('https://cms.example.com/media/cover.png')

    expect(
      resolveSeo({ site, path: '/a', contentTitle: '文章', coverUrl: '//evil.example.com/a.png' })
        .ogImageUrl,
    ).toBe(site.seoDefaults.default_og_image_url)
  })

  it('OG 标题与描述回退到 title/description', () => {
    const seo = resolveSeo({ site, path: '/a', contentTitle: '标题', summary: '摘要' })
    expect(seo.ogTitle).toBe(seo.title)
    expect(seo.ogDescription).toBe(seo.description)

    const explicit = resolveSeo({
      site,
      path: '/a',
      contentTitle: '标题',
      seo: { noindex: false, og_title: '分享标题', og_description: '分享描述' },
    })
    expect(explicit.ogTitle).toBe('分享标题')
    expect(explicit.ogDescription).toBe('分享描述')
  })

  it('robots 按 noindex 与 404 输出，文章页使用 article 类型', () => {
    expect(resolveSeo({ site, path: '/a', contentTitle: '标题' }).robots).toBe('index,follow')
    expect(
      resolveSeo({ site, path: '/a', contentTitle: '标题', seo: { noindex: true } }).robots,
    ).toBe('noindex,follow')

    const notFound = resolveSeo({ site, path: '/missing', contentTitle: '未找到', notFound: true })
    expect(notFound.robots).toBe('noindex,nofollow')
    expect(notFound.canonicalUrl).toBeUndefined()

    const article = resolveSeo({
      site,
      path: '/articles/a',
      contentTitle: '文章',
      ogType: 'article',
    })
    expect(article.ogType).toBe('article')
    expect(article.locale).toBe('zh_CN')
  })

  it('生成的地址不包含 localhost', () => {
    const seo = resolveSeo({ site, path: '/', contentTitle: '首页' })
    expect(JSON.stringify(seo)).not.toContain('localhost')
  })

  it('绝对地址解析只接受 http(s) 与站内路径', () => {
    expect(resolveAbsoluteUrl('https://example.com/a', 'https://cms.example.com')).toBe(
      'https://example.com/a',
    )
    expect(resolveAbsoluteUrl('/a', 'https://cms.example.com')).toBe('https://cms.example.com/a')
    expect(resolveAbsoluteUrl('//example.com/a', 'https://cms.example.com')).toBeUndefined()
    expect(resolveAbsoluteUrl('data:image/png;base64,xx', 'https://cms.example.com')).toBeUndefined()
    expect(resolveAbsoluteUrl('', 'https://cms.example.com')).toBeUndefined()
    expect(resolveAbsoluteUrl(null, 'https://cms.example.com')).toBeUndefined()
  })
})

import { describe, expect, it } from 'vitest'
import fixture from '../../fixtures/demo-release.json'
import { parseSnapshotBundle } from '../data/snapshot'
import { escapeHtml, renderHead } from '../seo/head'
import { organizationJsonLd } from '../seo/json-ld'
import { resolveSeo } from '../seo/metadata'

const site = parseSnapshotBundle(fixture).site
const pageSeo = resolveSeo({ site, path: '/about', contentTitle: '关于' })
const jsonLd = [organizationJsonLd(site)]

describe('HTML head 渲染', () => {
  it('输出 title、description、canonical、robots、OG 与 Twitter 标签', () => {
    const head = renderHead(pageSeo, jsonLd)

    expect(head).toContain('<title>关于 | 澄明科技</title>')
    expect(head).toContain('<meta name="description"')
    expect(head).toContain('<link rel="canonical" href="https://cms.example.com/about" />')
    expect(head).toContain('<meta name="robots" content="index,follow" />')
    expect(head).toContain('<meta property="og:type" content="website" />')
    expect(head).toContain('<meta property="og:site_name" content="澄明科技" />')
    expect(head).toContain('<meta property="og:url" content="https://cms.example.com/about" />')
    expect(head).toContain('<meta property="og:image" content="https://cms.example.com/media/hero.svg" />')
    expect(head).toContain('<meta name="twitter:card" content="summary_large_image" />')
    expect(head).toContain('<script type="application/ld+json">')
  })

  it('没有主图时输出摘要卡片且不含 twitter:image', () => {
    const noImageSite = {
      ...site,
      seoDefaults: { ...site.seoDefaults, default_og_image_url: undefined },
    }
    const head = renderHead(resolveSeo({ site: noImageSite, path: '/about', contentTitle: '关于' }), [])

    expect(head).toContain('<meta name="twitter:card" content="summary" />')
    expect(head).not.toContain('twitter:image')
    expect(head).not.toContain('og:image')
  })

  it('404 不输出 canonical 与 og:url', () => {
    const head = renderHead(
      resolveSeo({ site, path: '/missing', contentTitle: '页面未找到', notFound: true }),
      jsonLd,
    )

    expect(head).toContain('<meta name="robots" content="noindex,nofollow" />')
    expect(head).toContain('<title>页面未找到 | 澄明科技</title>')
    expect(head).not.toContain('rel="canonical"')
    expect(head).not.toContain('property="og:')
    expect(head).not.toContain('name="twitter:')
  })

  it('动态值做 HTML 转义，JSON-LD 不会提前闭合 script', () => {
    const seo = resolveSeo({
      site,
      path: '/a',
      contentTitle: '标题 "引号" <标签>',
      seo: { noindex: false, title: 'A "B" <C> & D' },
    })
    const head = renderHead(seo, [{ '@type': 'Thing', name: '</script><script>alert(1)</script>' }])

    expect(head).toContain('&quot;')
    expect(head).toContain('&lt;C&gt;')
    expect(head).toContain('&amp;')
    expect(head).not.toContain('</script><script>alert(1)</script>')
  })

  it('转义函数覆盖五个 HTML 特殊字符', () => {
    expect(escapeHtml(`& < > " '`)).toBe('&amp; &lt; &gt; &quot; &#39;')
    expect(escapeHtml('普通文本')).toBe('普通文本')
  })
})

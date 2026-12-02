import { describe, expect, it } from 'vitest'
import fixture from '../../fixtures/demo-release.json'
import { parseSnapshotBundle } from '../data/snapshot'
import type { ArticleViewData, SiteConfig } from '../data/types'
import { articleJsonLd, organizationJsonLd, serializeJsonLd } from '../seo/json-ld'

const site: SiteConfig = parseSnapshotBundle(fixture).site

const article: ArticleViewData = {
  title: '文章标题',
  path: '/articles/a',
  summary: '文章摘要',
  publishedAt: '2026-01-12T02:00:00Z',
  updatedAt: '2026-01-14T03:00:00Z',
  tags: [],
  bodyHtml: '<p>正文</p>',
  authorName: '林澄',
}

describe('Organization JSON-LD', () => {
  it('输出名称、地址、logo 与 sameAs', () => {
    expect(organizationJsonLd(site)).toEqual({
      '@context': 'https://schema.org',
      '@type': 'Organization',
      name: '澄明科技',
      url: 'https://cms.example.com',
      logo: 'https://cms.example.com/media/hero.svg',
      sameAs: ['https://github.com/BiaogeAI002'],
    })
  })

  it('可选字段缺失时省略而不是输出 null', () => {
    const minimal: SiteConfig = {
      ...site,
      organization: { name: '澄明科技', url: 'https://cms.example.com' },
    }
    const node = organizationJsonLd(minimal)

    expect(node).not.toHaveProperty('logo')
    expect(node).not.toHaveProperty('sameAs')
    expect(Object.values(node)).not.toContain(null)
  })
})

describe('Article JSON-LD', () => {
  it('输出 headline、时间、作者、发布者与主页面', () => {
    expect(
      articleJsonLd({
        site,
        article,
        canonicalUrl: 'https://cms.example.com/articles/a',
        imageUrl: 'https://cms.example.com/media/hero.svg',
      }),
    ).toEqual({
      '@context': 'https://schema.org',
      '@type': 'Article',
      headline: '文章标题',
      datePublished: '2026-01-12T02:00:00Z',
      dateModified: '2026-01-14T03:00:00Z',
      mainEntityOfPage: { '@type': 'WebPage', '@id': 'https://cms.example.com/articles/a' },
      publisher: {
        '@type': 'Organization',
        name: '澄明科技',
        url: 'https://cms.example.com',
      },
      description: '文章摘要',
      image: ['https://cms.example.com/media/hero.svg'],
      author: { '@type': 'Person', name: '林澄' },
    })
  })

  it('摘要、图片与作者缺失时省略对应字段', () => {
    const node = articleJsonLd({
      site,
      article: { ...article, summary: '', authorName: undefined },
      canonicalUrl: 'https://cms.example.com/articles/a',
    })

    expect(node).not.toHaveProperty('description')
    expect(node).not.toHaveProperty('image')
    expect(node).not.toHaveProperty('author')
    expect(Object.values(node)).not.toContain(null)
  })

  it('序列化时转义脚本闭合与行分隔符', () => {
    const serialized = serializeJsonLd({ '@type': 'Thing', name: '</script><script>alert(1)</script>\u2028' })

    expect(serialized).not.toContain('</script>')
    expect(serialized).toContain('\\u003c/script\\u003e')
    expect(serialized).toContain('\\u2028')
  })
})

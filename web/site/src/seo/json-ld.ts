import type { ArticleViewData, SiteConfig } from '../data/types'

export type JsonLdNode = Readonly<Record<string, unknown>>

/**
 * Organization 结构化数据（spec 8.5）：输出到所有公开页面。
 * 缺失字段直接省略，不能输出 null，否则富媒体测试会判定字段类型非法。
 */
export function organizationJsonLd(site: SiteConfig): JsonLdNode {
  const organization = site.organization
  const node: Record<string, unknown> = {
    '@context': 'https://schema.org',
    '@type': 'Organization',
    name: organization.name,
    url: organization.url,
  }
  if (organization.logo_url) node.logo = organization.logo_url
  if (organization.same_as && organization.same_as.length > 0) {
    node.sameAs = [...organization.same_as]
  }
  return Object.freeze(node)
}

export interface ArticleJsonLdInput {
  readonly site: SiteConfig
  readonly article: ArticleViewData
  readonly canonicalUrl: string
  readonly imageUrl?: string
}

/** 文章页额外输出 Article；author 缺失时省略，而不是伪造作者。 */
export function articleJsonLd(input: ArticleJsonLdInput): JsonLdNode {
  const { article, site } = input
  const node: Record<string, unknown> = {
    '@context': 'https://schema.org',
    '@type': 'Article',
    headline: article.title,
    datePublished: article.publishedAt,
    dateModified: article.updatedAt,
    mainEntityOfPage: { '@type': 'WebPage', '@id': input.canonicalUrl },
    publisher: {
      '@type': 'Organization',
      name: site.organization.name,
      url: site.organization.url,
    },
  }
  if (article.summary) node.description = article.summary
  if (input.imageUrl) node.image = [input.imageUrl]
  if (article.authorName) {
    node.author = { '@type': 'Person', name: article.authorName }
  }
  return Object.freeze(node)
}

/**
 * 序列化为可嵌入 `<script type="application/ld+json">` 的文本。
 * 转义 `<`/`>`/`&` 与行分隔符，防止内容里的 `</script>` 提前闭合标签。
 */
export function serializeJsonLd(node: JsonLdNode): string {
  return JSON.stringify(node)
    .replaceAll('<', '\\u003c')
    .replaceAll('>', '\\u003e')
    .replaceAll('&', '\\u0026')
    .replaceAll(' ', '\\u2028')
    .replaceAll(' ', '\\u2029')
}

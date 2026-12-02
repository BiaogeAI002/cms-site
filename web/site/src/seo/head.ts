import { serializeJsonLd, type JsonLdNode } from './json-ld'
import type { ResolvedSeo } from './metadata'

const HTML_ESCAPES: Readonly<Record<string, string>> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
}

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => HTML_ESCAPES[character] ?? character)
}

/**
 * 输出整页 head 标签。所有动态值经过 HTML 转义；JSON-LD 由服务端序列化，
 * 运营内容无法注入任意脚本（spec 8.5）。
 */
export function renderHead(seo: ResolvedSeo, jsonLd: readonly JsonLdNode[]): string {
  const tags: string[] = [
    `<title>${escapeHtml(seo.title)}</title>`,
    `<meta name="description" content="${escapeHtml(seo.description)}" />`,
    `<meta name="robots" content="${escapeHtml(seo.robots)}" />`,
  ]

  if (seo.canonicalUrl) {
    tags.push(`<link rel="canonical" href="${escapeHtml(seo.canonicalUrl)}" />`)
  }

  // 404 不参与社交分享，省略 OG/Twitter，避免把不存在的页面当作可分享内容。
  if (!seo.notFound) {
    tags.push(
      `<meta property="og:type" content="${escapeHtml(seo.ogType)}" />`,
      `<meta property="og:site_name" content="${escapeHtml(seo.siteName)}" />`,
      `<meta property="og:title" content="${escapeHtml(seo.ogTitle)}" />`,
      `<meta property="og:description" content="${escapeHtml(seo.ogDescription)}" />`,
    )
    if (seo.canonicalUrl) {
      tags.push(`<meta property="og:url" content="${escapeHtml(seo.canonicalUrl)}" />`)
    }
    if (seo.ogImageUrl) {
      tags.push(`<meta property="og:image" content="${escapeHtml(seo.ogImageUrl)}" />`)
    }
    tags.push(`<meta property="og:locale" content="${escapeHtml(seo.locale)}" />`)

    // 有主图时用大图卡片，否则输出基础摘要卡片，避免 og:image 空值。
    tags.push(
      `<meta name="twitter:card" content="${seo.ogImageUrl ? 'summary_large_image' : 'summary'}" />`,
      `<meta name="twitter:title" content="${escapeHtml(seo.ogTitle)}" />`,
      `<meta name="twitter:description" content="${escapeHtml(seo.ogDescription)}" />`,
    )
    if (seo.ogImageUrl) {
      tags.push(`<meta name="twitter:image" content="${escapeHtml(seo.ogImageUrl)}" />`)
    }
  }

  for (const node of jsonLd) {
    tags.push(`<script type="application/ld+json">${serializeJsonLd(node)}</script>`)
  }

  return tags.join('\n    ')
}

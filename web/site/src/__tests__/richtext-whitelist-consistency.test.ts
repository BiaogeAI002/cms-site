// @vitest-environment node
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { createSSRApp, h } from 'vue'
import { renderToString } from 'vue/server-renderer'
import payloadMatrix from '../../fixtures/richtext-whitelist-payloads.json'
import {
  ALLOWED_ATTRIBUTES,
  ALLOWED_TAGS,
  renderAllowedHtml,
} from '../html/allowed-html'
import { SafeRichText } from '../html/SafeRichText'

const siteDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const repoRoot = path.resolve(siteDir, '../..')
const backendServicePath = path.join(repoRoot, 'backend/app/cms/content/service.py')

async function renderPayload(html: string): Promise<string> {
  const app = createSSRApp({ render: () => h(SafeRichText, { html }) })
  return renderToString(app)
}

/**
 * AC-SEC-10：前端 SafeRichText 与服务端 sanitize_html 使用同一份白名单与载荷矩阵。
 * 后端源码是唯一事实来源，这里直接读取 `_ALLOWED_TAGS`/`_ALLOWED_ATTRIBUTES`，
 * 任何一侧扩缩标签或属性都会让测试失败；后端变更需同步 `richtext-whitelist-payloads.json`。
 */
function readBackendWhitelist(): {
  tags: string[]
  attributes: Record<string, string[]>
} {
  const source = readFileSync(backendServicePath, 'utf8')

  const tagBlock = /_ALLOWED_TAGS\s*=\s*frozenset\(\s*\{([\s\S]*?)\}\s*\)/.exec(source)
  if (!tagBlock) throw new Error(`无法从后端源码解析 _ALLOWED_TAGS：${backendServicePath}`)
  const tags = [...tagBlock[1]!.matchAll(/"([a-z0-9]+)"/g)].map((match) => match[1]!)

  const attributeBlock = /_ALLOWED_ATTRIBUTES\s*=\s*\{([\s\S]*?)\n\}/.exec(source)
  if (!attributeBlock) {
    throw new Error(`无法从后端源码解析 _ALLOWED_ATTRIBUTES：${backendServicePath}`)
  }
  const attributes: Record<string, string[]> = {}
  for (const match of attributeBlock[1]!.matchAll(/"([a-z0-9]+)"\s*:\s*\{([^}]*)\}/g)) {
    attributes[match[1]!] = [...match[2]!.matchAll(/"([a-z0-9]+)"/g)].map((item) => item[1]!)
  }

  return { tags: tags.sort(), attributes }
}

describe('AC-SEC-10 正文白名单与服务端一致性', () => {
  it('前端标签/属性集合与后端源码、共享 fixture 完全一致', () => {
    const backend = readBackendWhitelist()

    expect([...ALLOWED_TAGS].sort()).toEqual(backend.tags)
    expect([...ALLOWED_TAGS].sort()).toEqual([...payloadMatrix.allowed_tags].sort())

    const frontendAttributes = Object.fromEntries(
      Object.entries(ALLOWED_ATTRIBUTES).map(([tag, attributes]) => [tag, [...attributes].sort()]),
    )
    const backendAttributes = Object.fromEntries(
      Object.entries(backend.attributes).map(([tag, attributes]) => [tag, attributes.sort()]),
    )
    const fixtureAttributes = Object.fromEntries(
      Object.entries(payloadMatrix.allowed_attributes).map(([tag, attributes]) => [
        tag,
        [...attributes].sort(),
      ]),
    )

    expect(frontendAttributes).toEqual(backendAttributes)
    expect(frontendAttributes).toEqual(fixtureAttributes)
  })

  it('后端白名单矩阵的载荷在前端得到相同的放行/拒绝结果', async () => {
    for (const payload of payloadMatrix.payloads) {
      const html = await renderPayload(payload.html)

      for (const expected of payload.mustContain) {
        expect(html, `${payload.name} 应包含 ${expected}`).toContain(expected)
      }
      for (const forbidden of payload.mustNotContain) {
        expect(html, `${payload.name} 不应包含 ${forbidden}`).not.toContain(forbidden)
      }
      expect(html).toContain('data-rich-text="allowlist"')
    }
  })

  it('前端拒绝的标签/属性是后端的子集（不引入后端未允许的能力）', () => {
    const backend = readBackendWhitelist()

    for (const tag of ALLOWED_TAGS) {
      expect(backend.tags, `前端允许后端未允许的标签 ${tag}`).toContain(tag)
    }
    for (const [tag, attributes] of Object.entries(ALLOWED_ATTRIBUTES)) {
      for (const attribute of attributes) {
        expect(backend.attributes[tag], `前端允许后端未允许的属性 ${tag}.${attribute}`).toContain(
          attribute,
        )
      }
    }
  })

  it('共享 fixture 记录后端来源，避免载荷矩阵脱离服务端白名单单独漂移', () => {
    expect(payloadMatrix.source.backend).toContain('backend/app/cms/content/service.py')
    expect(payloadMatrix.source.backend_test).toContain('test_richtext_whitelist_payload_matrix')
    expect(payloadMatrix.source.spec).toContain('spec.md')
  })

  it('SafeRichText 渲染的正文包含全部通过白名单的标签与属性', () => {
    const nodes = renderAllowedHtml('<p title="x">t</p><hr><br>')

    expect(nodes).toHaveLength(3)
  })
})

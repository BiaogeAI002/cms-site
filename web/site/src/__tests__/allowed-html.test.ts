import { describe, expect, it } from 'vitest'
import { createSSRApp, h } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { decodeEntities, parseAllowedHtml, renderAllowedHtml } from '../html/allowed-html'
import { SafeRichText } from '../html/SafeRichText'

async function render(html: string): Promise<string> {
  const app = createSSRApp({ render: () => h('div', renderAllowedHtml(html)) })
  return renderToString(app)
}

describe('正文白名单解析', () => {
  it('保留白名单标签与结构', async () => {
    const html = await render(
      '<h2>标题</h2><p>段落 <strong>加粗</strong> <em>强调</em></p><ul><li>一</li><li>二</li></ul>',
    )

    expect(html).toContain('<h2>标题</h2>')
    expect(html).toContain('<strong>加粗</strong>')
    expect(html).toContain('<em>强调</em>')
    expect(html).toContain('<ul><li>一</li><li>二</li></ul>')
  })

  it('script/style/iframe/form 连内容移除，后续正文继续渲染', async () => {
    const html = await render(
      '<script>alert(1)</script><style>p{color:red}</style><iframe src="https://x"></iframe>' +
        '<form action="/x"><input name="a"><button>提交</button></form><p>保留内容</p>',
    )

    expect(html).not.toContain('alert(1)')
    expect(html).not.toContain('color:red')
    expect(html).not.toContain('<iframe')
    expect(html).not.toContain('<form')
    expect(html).not.toContain('<input')
    expect(html).not.toContain('提交')
    expect(html).toContain('<p>保留内容</p>')
  })

  it('自闭合危险标签不会吞掉后续内容', async () => {
    const html = await render('<p>前</p><input type="text"><meta charset="utf-8"><p>后</p>')

    expect(html).toBe('<div><p>前</p><p>后</p></div>')
  })

  it('事件处理器、样式与任意属性被剥离', async () => {
    const html = await render(
      '<p class="x" style="color:red" onclick="alert(1)" data-x="1">文本</p>' +
        '<img src="/media/a.png" alt="图" onerror="alert(1)" width="12" height="12px">',
    )

    expect(html).not.toContain('onclick')
    expect(html).not.toContain('onerror')
    expect(html).not.toContain('style=')
    expect(html).not.toContain('class=')
    expect(html).not.toContain('data-x')
    expect(html).toContain('<p>文本</p>')
    expect(html).toContain('src="/media/a.png"')
    expect(html).toContain('alt="图"')
    expect(html).toContain('width="12"')
    expect(html).not.toContain('height=')
  })

  it('危险链接只移除 href，锚点保留文本（与后端属性级拒绝一致）', async () => {
    const html = await render('<p><a href="javascript:alert(1)">危险链接</a></p>')

    expect(html).toBe('<div><p><a>危险链接</a></p></div>')
    expect(html).not.toContain('javascript:')
  })

  it('外链补 rel，站内链接保持原样', async () => {
    const html = await render(
      '<p><a href="https://example.com/a" title="外部">外链</a><a href="/about">站内</a></p>',
    )

    expect(html).toContain('<a href="https://example.com/a" rel="noopener noreferrer" title="外部">外链</a>')
    expect(html).toContain('<a href="/about">站内</a>')
    expect(html).not.toContain('target=')
  })

  it('危险或缺失图片地址只移除 src，img 与 alt 保留（与后端属性级拒绝一致）', async () => {
    const html = await render(
      '<p>前</p><img src="javascript:alert(1)" alt="a"><img src="//evil.example.com/a.png" alt="b">' +
        '<img src="data:image/png;base64,xx" alt="c"><img alt="无地址"><p>后</p>',
    )

    expect(html).toBe(
      '<div><p>前</p><img alt="a"><img alt="b"><img alt="c"><img alt="无地址"><p>后</p></div>',
    )
    expect(html).not.toContain('javascript:')
    expect(html).not.toContain('data:image')
    expect(html).not.toContain('evil.example.com')
  })

  it('表格属性只保留数字并限制跨度上限', async () => {
    const html = await render(
      '<table><thead><tr><th colspan="2" rowspan="500" onclick="x">表头</th></tr></thead>' +
        '<tbody><tr><td colspan="1.5">单元格</td></tr></tbody></table>',
    )

    expect(html).toContain('<th colspan="2" rowspan="100">')
    expect(html).not.toContain('onclick')
    expect(html).toContain('<td>单元格</td>')
  })

  it('实体解码覆盖命名与数字形式，未知实体保留原文', async () => {
    expect(decodeEntities('&amp;&lt;&gt;&quot;&apos;&#65;&#x42;&nbsp;')).toBe('&<>"\'AB ')
    expect(decodeEntities('&unknown; &#x110000;')).toBe('&unknown; &#x110000;')
    expect(await render('<p>&lt;script&gt; &amp; &#39;</p>')).toBe('<div><p>&lt;script&gt; &amp; &#39;</p></div>')
  })

  it('注释、声明与不完整标签按安全方式处理', async () => {
    expect(await render('<!-- 注释 --><!doctype html><?xml version="1.0"?><p>正文</p>')).toBe(
      '<div><p>正文</p></div>',
    )
    expect(await render('<p>1 < 2</p>')).toBe('<div><p>1 &lt; 2</p></div>')
    expect(await render('<p>未闭合')).toBe('<div><p>未闭合</p></div>')
  })

  it('非白名单标签剥壳保留内容，孤立闭合标签忽略', async () => {
    const html = await render('<div class="wrap"><section><p>内容</p></section></div></span>')

    expect(html).toBe('<div><p>内容</p></div>')
  })

  it('属性值中的 > 不会提前结束标签，单引号与无引号属性同样解析', async () => {
    const html = await render(
      `<a href=/about title="a>b">x</a><a href=/about title='单引号'>y</a>`,
    )

    expect(html).toContain('title="a&gt;b"')
    expect(html).toContain('<a href="/about" title="单引号">y</a>')
  })

  it('深层嵌套被截断而不是崩溃', () => {
    const nodes = parseAllowedHtml(`${'<p>'.repeat(80)}文字${'</p>'.repeat(80)}`)

    expect(nodes).toHaveLength(1)
    let depth = 0
    let current = nodes[0]
    while (current && current.type === 'element' && current.children[0]?.type === 'element') {
      depth += 1
      current = current.children[0]
    }
    expect(depth).toBeLessThanOrEqual(50)
  })

  it('未闭合的危险标签丢弃剩余内容，未完成的起始标签按文本处理', async () => {
    expect(await render('<p>前</p><script>alert(1)')).toBe('<div><p>前</p></div>')
    expect(await render('<p')).toBe('<div>&lt;p</div>')
  })

  it('空属性名被跳过，闭合标签允许空白', async () => {
    expect(await render('<a href="/about" ="ignored">x</a>')).toBe('<div><a href="/about">x</a></div>')
    expect(await render('<p>段落</p >')).toBe('<div><p>段落</p></div>')
  })

  it('空输入返回空树', () => {
    expect(parseAllowedHtml('')).toEqual([])
  })
})

describe('SafeRichText 组件', () => {
  it('以白名单 VNode 渲染正文，不注入原始 HTML', async () => {
    const app = createSSRApp({
      render: () => h(SafeRichText, { html: '<p>正文</p><script>alert(1)</script>' }),
    })
    const html = await renderToString(app)

    expect(html).toContain('data-rich-text="allowlist"')
    expect(html).toContain('<p>正文</p>')
    expect(html).not.toContain('<script')
  })
})

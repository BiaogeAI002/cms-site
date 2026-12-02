import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  CONTENT_STATUS_LABELS,
  articleToForm,
  buildArticlePath,
  canSubmitReview,
  createEmptyArticleForm,
  createEmptySeoForm,
  detectUnsupportedRichText,
  formToCreateRequest,
  formToSeoMeta,
  formToUpdateRequest,
  isEditableStatus,
  normalizeSeoMeta,
  parseRichTextHtml,
  sanitizeArticleDetail,
  sanitizeArticleHtml,
  seoMetaToForm,
  serializeRichText,
  toArticleSummary,
  validateArticleForm,
  validateArticleSlug,
  validateArticleWrite,
  validateSeoForm,
  type ArticleForm,
  type RichTextFragment,
  type SeoForm,
} from './article'
import { DEMO_ARTICLES } from './demo-content'
import { ValidationError } from './errors'

const article = DEMO_ARTICLES[0]!
const tags = article.tags

function validForm(): ArticleForm {
  return {
    title: '新的文章',
    slug: 'new-article',
    channelId: 'channel-1',
    summary: '摘要',
    coverMediaId: null,
    tagIds: [],
    seo: createEmptySeoForm(),
    fragments: [{ kind: 'paragraph', text: '正文内容' }],
  }
}

function validationMessage(run: () => void): string {
  try {
    run()
  } catch (error) {
    return error instanceof Error ? error.message : String(error)
  }
  return ''
}

describe('富文本片段', () => {
  it('序列化时转义 HTML、合并连续列表项并跳过空片段', () => {
    const html = serializeRichText([
      { kind: 'heading', level: 2, text: '标题 <1>' },
      { kind: 'paragraph', text: 'a & b\n第二行' },
      { kind: 'list_item', text: 'one' },
      { kind: 'list_item', text: 'two' },
      { kind: 'quote', text: '引用' },
      { kind: 'paragraph', text: '   ' },
    ])

    expect(html).toBe(
      '<h2>标题 &lt;1&gt;</h2><p>a &amp; b<br>第二行</p><ul><li>one</li><li>two</li></ul><blockquote>引用</blockquote>',
    )
  })

  it('没有有效片段时返回空字符串', () => {
    expect(serializeRichText([])).toBe('')
    expect(serializeRichText([{ kind: 'paragraph', text: ' ' }])).toBe('')
  })

  it('能从清洗后的 HTML 还原片段，并丢弃脚本内容', () => {
    const fragments: RichTextFragment[] = [
      { kind: 'heading', level: 3, text: '小标题' },
      { kind: 'paragraph', text: '段落' },
      { kind: 'list_item', text: '列表一' },
      { kind: 'list_item', text: '列表二' },
      { kind: 'quote', text: '引用' },
    ]

    expect(parseRichTextHtml(serializeRichText(fragments))).toEqual(fragments)
    expect(parseRichTextHtml('<script>alert(1)</script><p>保留</p>')).toEqual([
      { kind: 'paragraph', text: '保留' },
    ])
    expect(parseRichTextHtml('<table><tr><td>表格文本</td></tr></table>')).toEqual([
      { kind: 'paragraph', text: '表格文本' },
    ])
    expect(parseRichTextHtml('裸文本')).toEqual([{ kind: 'paragraph', text: '裸文本' }])
    expect(parseRichTextHtml('   ')).toEqual([])
    expect(parseRichTextHtml('<p>第一行<br>第二行</p>')).toEqual([
      { kind: 'paragraph', text: '第一行\n第二行' },
    ])
    expect(
      parseRichTextHtml(serializeRichText([{ kind: 'paragraph', text: '第一行\n第二行' }])),
    ).toEqual([{ kind: 'paragraph', text: '第一行\n第二行' }])
  })

  it('检测编辑器无法无损保存的标签', () => {
    expect(detectUnsupportedRichText('')).toEqual({ unsupportedTags: [] })
    expect(
      detectUnsupportedRichText(
        '<h2>标题</h2><p>段落<br>换行</p><ul><li>列表</li></ul><blockquote>引用</blockquote>',
      ),
    ).toEqual({ unsupportedTags: [] })
    expect(
      detectUnsupportedRichText(
        '<p>正文 <strong>加粗</strong> <a href="/x">链接</a></p>' +
          '<img src="https://cdn.example.com/x.png" alt="图">' +
          '<table><tr><td>表</td></tr></table><ol><li>一</li></ol><hr>',
      ),
    ).toEqual({ unsupportedTags: ['a', 'hr', 'img', 'ol', 'strong', 'table'] })
  })
})

describe('富文本白名单清洗', () => {
  it('移除脚本、事件属性、style 与危险 URL，保留安全链接和图片', () => {
    const result = sanitizeArticleHtml(
      '<p>安全<script>alert(1)</script><a href="javascript:alert(1)" onclick="x">bad</a>' +
        '<a href="https://example.com" target="_blank">good</a>' +
        '<img src="data:image/png;base64,x" onerror="x">' +
        '<img src="https://cdn.example.com/a.png" alt="图" width="640"></p>',
    )

    expect(result.html).not.toContain('script')
    expect(result.html).not.toContain('javascript:')
    expect(result.html).not.toContain('onclick')
    expect(result.html).not.toContain('onerror')
    expect(result.html).not.toContain('data:')
    expect(result.html).toContain('https://example.com')
    expect(result.html).toContain('rel="noopener noreferrer"')
    expect(result.html).toContain('https://cdn.example.com/a.png')
    expect(result.removed).toBeGreaterThan(0)
  })

  it('剥离白名单外标签但保留文本，删除 iframe/style 整段内容', () => {
    const result = sanitizeArticleHtml(
      '<div><p>保留文本</p></div><style>p{color:red}</style><iframe src="x">frame</iframe>' +
        '<table><tr><td colspan="2" rowspan="bad">cell</td></tr></table>',
    )

    expect(result.html).toContain('<p>保留文本</p>')
    expect(result.html).not.toContain('<div')
    expect(result.html).not.toContain('color:red')
    expect(result.html).not.toContain('frame')
    expect(result.html).toContain('colspan="2"')
    expect(result.html).not.toContain('rowspan')
    expect(result.removed).toBeGreaterThan(0)
  })

  it('空 HTML 清洗后仍为空，注释节点被移除', () => {
    expect(sanitizeArticleHtml('')).toEqual({ html: '', removed: 0 })
    expect(sanitizeArticleHtml('<p>a<!-- comment -->b</p>')).toEqual({
      html: '<p>ab</p>',
      removed: 1,
    })
  })

  it('环境无法解析 HTML 时拒绝保存，缓存恢复也丢弃该条', () => {
    vi.stubGlobal('DOMParser', undefined)

    expect(() => sanitizeArticleHtml('<p>x</p>')).toThrow(ValidationError)
    expect(sanitizeArticleDetail(DEMO_ARTICLES[0])).toBeUndefined()
  })
})

describe('slug 与路径', () => {
  it('接受小写字母、数字与单连字符', () => {
    expect(validateArticleSlug('hello-world')).toBeUndefined()
    expect(validateArticleSlug('a1-b2')).toBeUndefined()
  })

  it('拒绝空值、非法字符、连续连字符、超长与保留字', () => {
    expect(validateArticleSlug('')).toContain('不能为空')
    expect(validateArticleSlug('Hello')).toContain('小写字母')
    expect(validateArticleSlug('-start')).toContain('小写字母')
    expect(validateArticleSlug('a--b')).toContain('小写字母')
    expect(validateArticleSlug('a b')).toContain('小写字母')
    expect(validateArticleSlug('a'.repeat(81))).toContain('80')
    expect(validateArticleSlug('api')).toContain('保留字')
  })

  it('按频道 path 拼接文章路径', () => {
    expect(buildArticlePath('/news', 'hello')).toBe('/news/hello')
    expect(buildArticlePath('/news/', 'hello')).toBe('/news/hello')
    expect(buildArticlePath(undefined, 'hello')).toBe('/hello')
  })
})

describe('SEO 字段', () => {
  it('空表单生成完整默认值，可往返转换', () => {
    const empty = createEmptySeoForm()
    expect(empty).toEqual({
      title: '',
      description: '',
      canonicalUrl: '',
      ogTitle: '',
      ogDescription: '',
      ogImageUrl: '',
      noindex: false,
    })
    expect(normalizeSeoMeta(undefined)).toEqual({
      title: null,
      description: null,
      canonical_url: null,
      og_title: null,
      og_description: null,
      og_image_url: null,
      noindex: false,
    })
    expect(seoMetaToForm(formToSeoMeta(empty))).toEqual(empty)
  })

  it('空字符串写回契约时转成 null', () => {
    expect(formToSeoMeta(createEmptySeoForm())).toMatchObject({
      title: null,
      description: null,
      canonical_url: null,
      noindex: false,
    })
  })

  it('校验长度与 http(s) 绝对地址', () => {
    const form: SeoForm = {
      title: 'a'.repeat(71),
      description: 'b'.repeat(301),
      canonicalUrl: 'javascript:alert(1)',
      ogTitle: 'c'.repeat(71),
      ogDescription: 'd'.repeat(301),
      ogImageUrl: 'data:image/png;base64,x',
      noindex: false,
    }
    const errors = validateSeoForm(form)

    expect(errors['seo.title']).toContain('70')
    expect(errors['seo.description']).toContain('300')
    expect(errors['seo.canonicalUrl']).toContain('http(s)')
    expect(errors['seo.ogTitle']).toContain('70')
    expect(errors['seo.ogDescription']).toContain('300')
    expect(errors['seo.ogImageUrl']).toContain('http(s)')

    expect(
      validateSeoForm({
        ...createEmptySeoForm(),
        canonicalUrl: 'https://example.com/a',
        ogImageUrl: 'http://example.com/a.png',
      }),
    ).toEqual({})
  })
})

describe('文章表单', () => {
  it('从契约 ArticleDetail 还原表单字段与正文片段', () => {
    const form = articleToForm(article)

    expect(form.title).toBe(article.title)
    expect(form.slug).toBe(article.slug)
    expect(form.channelId).toBe(article.channel_id)
    expect(form.tagIds).toEqual(tags.map((tag) => tag.id))
    expect(form.coverMediaId).toBe(article.cover_media_id)
    expect(form.fragments.length).toBeGreaterThan(0)
    expect(form.seo.noindex).toBe(false)
  })

  it('空表单报告必填、slug、频道与正文字段错误', () => {
    const errors = validateArticleForm(createEmptyArticleForm())

    expect(errors.title).toBeTruthy()
    expect(errors.slug).toBeTruthy()
    expect(errors.channelId).toBeTruthy()
    expect(errors.body).toBeTruthy()
  })

  it('完整表单通过校验并可生成创建/更新请求', () => {
    const form = validForm()
    expect(validateArticleForm(form)).toEqual({})

    const create = formToCreateRequest(form)
    expect(create).toMatchObject({
      channel_id: 'channel-1',
      title: '新的文章',
      slug: 'new-article',
      summary: '摘要',
      cover_media_id: null,
      body_html: '<p>正文内容</p>',
    })
    expect(formToUpdateRequest(form, 7)).toMatchObject({ revision: 7, title: '新的文章' })
  })

  it('仓库层复验拒绝非法字段、空正文与超量标签', () => {
    const base = {
      title: '标题',
      slug: 'slug',
      summary: '',
      bodyHtml: '<p>x</p>',
      channelId: 'channel-1',
      tagIds: [],
      seo: normalizeSeoMeta(undefined),
    }

    expect(validationMessage(() => validateArticleWrite({ ...base, title: ' ' }))).toContain('标题')
    expect(validationMessage(() => validateArticleWrite({ ...base, slug: 'Bad' }))).toContain('slug')
    expect(validationMessage(() => validateArticleWrite({ ...base, bodyHtml: ' ' }))).toContain('正文')
    expect(
      validationMessage(() => validateArticleWrite({ ...base, bodyHtml: 'a'.repeat(200_001) })),
    ).toContain('200,000')
    expect(
      validationMessage(() =>
        validateArticleWrite({ ...base, tagIds: Array.from({ length: 31 }, (_, i) => `t${i}`) }),
      ),
    ).toContain('30')
    expect(
      validationMessage(() =>
        validateArticleWrite({
          ...base,
          seo: normalizeSeoMeta({ canonical_url: 'javascript:x', noindex: false }),
        }),
      ),
    ).toContain('http(s)')
    expect(() => validateArticleWrite(base)).not.toThrow()
  })

  it('摘要、标签数量与超长标题参与表单校验', () => {
    const form = { ...validForm(), summary: 's'.repeat(501), tagIds: Array.from({ length: 31 }, (_, i) => `${i}`) }
    const errors = validateArticleForm(form)

    expect(errors.summary).toContain('500')
    expect(errors.tags).toContain('30')
    expect(validateArticleForm({ ...validForm(), title: 'a'.repeat(201) }).title).toContain('200')
  })
})

describe('文章读取与摘要', () => {
  it('摘要不包含正文与 SEO 字段', () => {
    const summary = toArticleSummary(article)

    expect(summary.id).toBe(article.id)
    expect('body_html' in summary).toBe(false)
    expect('seo' in summary).toBe(false)
  })

  it('校验并清理本地缓存中的文章结构', () => {
    const sanitized = sanitizeArticleDetail(article)
    expect(sanitized?.id).toBe(article.id)
    expect(sanitized?.body_html).toContain('<h2>')

    expect(sanitizeArticleDetail(null)).toBeUndefined()
    expect(sanitizeArticleDetail({})).toBeUndefined()
    expect(sanitizeArticleDetail({ ...article, revision: 0 })).toBeUndefined()
    expect(sanitizeArticleDetail({ ...article, status: 'unknown' })).toBeUndefined()
    expect(sanitizeArticleDetail({ ...article, author: null })).toBeUndefined()
    expect(sanitizeArticleDetail({ ...article, tags: [{ id: 'x' }] })).toBeUndefined()
    expect(
      sanitizeArticleDetail({ ...article, body_html: '<script>alert(1)</script>' }),
    ).toBeUndefined()
  })

  it('状态机辅助函数与标签文案与 spec 一致', () => {
    expect(isEditableStatus('draft')).toBe(true)
    expect(isEditableStatus('approved')).toBe(true)
    expect(isEditableStatus('published')).toBe(true)
    expect(isEditableStatus('pending_review')).toBe(false)
    expect(isEditableStatus('offline')).toBe(false)
    expect(canSubmitReview('draft')).toBe(true)
    expect(canSubmitReview('offline')).toBe(true)
    expect(canSubmitReview('approved')).toBe(false)
    expect(CONTENT_STATUS_LABELS.pending_review).toBe('待审')
  })
})

describe('文章请求校验错误类型', () => {
  it('非法写入抛出 ValidationError（422）', () => {
    try {
      validateArticleWrite({
        title: '',
        slug: '',
        summary: '',
        bodyHtml: '',
        channelId: '',
        tagIds: [],
        seo: normalizeSeoMeta(undefined),
      })
    } catch (error) {
      expect(error).toBeInstanceOf(ValidationError)
      expect((error as ValidationError).status).toBe(422)
      return
    }
    throw new Error('应当抛出 ValidationError')
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
})

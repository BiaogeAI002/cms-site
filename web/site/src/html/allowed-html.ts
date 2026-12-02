import { h, type VNode } from 'vue'

/**
 * 与后端正文清洗白名单一致（spec 9.3 / backend/app/cms/content/service.py）。
 * AC-SEC-10 的一致性测试会读取后端源码与共享载荷 fixture，任何一侧扩缩白名单都会失败。
 */
export const ALLOWED_TAGS: ReadonlySet<string> = new Set([
  'p',
  'br',
  'strong',
  'b',
  'em',
  'i',
  'u',
  's',
  'h2',
  'h3',
  'h4',
  'ul',
  'ol',
  'li',
  'blockquote',
  'a',
  'img',
  'figure',
  'figcaption',
  'table',
  'thead',
  'tbody',
  'tr',
  'th',
  'td',
  'code',
  'pre',
  'hr',
])

/** 允许的属性集合同样与后端 `_ALLOWED_ATTRIBUTES` 对齐；其余属性一律丢弃。 */
export const ALLOWED_ATTRIBUTES: Readonly<Record<string, readonly string[]>> = Object.freeze({
  a: Object.freeze(['href', 'title', 'target']),
  img: Object.freeze(['src', 'alt', 'width', 'height']),
  th: Object.freeze(['colspan', 'rowspan']),
  td: Object.freeze(['colspan', 'rowspan']),
})

const VOID_TAGS = new Set(['br', 'img', 'hr'])
/** 这些危险标签自身没有闭合标签与内容，不能按“丢弃整段”处理。 */
const DROP_VOID_TAGS = new Set(['input', 'link', 'meta', 'base'])

/** 连内容一起移除：即使服务端清洗被绕过，也不会把脚本/表单结构带进公开页面。 */
const DROP_WITH_CONTENT = new Set([
  'script',
  'style',
  'iframe',
  'object',
  'embed',
  'form',
  'input',
  'link',
  'meta',
  'svg',
  'math',
  'template',
  'noscript',
  'title',
  'base',
  'textarea',
  'select',
  'option',
])

/** 与服务端区块嵌套上限一致，防止异常深层 HTML 拖垮渲染。 */
const MAX_NESTING_DEPTH = 50
const MAX_COLSPAN = 100

const NAMED_ENTITIES: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
}

export interface HtmlTextNode {
  readonly type: 'text'
  readonly text: string
}

export interface HtmlElementNode {
  readonly type: 'element'
  readonly tag: string
  readonly props: Readonly<Record<string, string>>
  readonly children: readonly AllowedHtmlNode[]
}

export type AllowedHtmlNode = HtmlTextNode | HtmlElementNode

interface MutableElement {
  readonly tag: string
  readonly props: Record<string, string>
  readonly children: MutableNode[]
}

interface MutableText {
  readonly type: 'text'
  readonly text: string
}

type MutableNode = MutableElement | MutableText

interface OpenTag {
  readonly kind: 'open'
  readonly name: string
  readonly attrs: Record<string, string>
  readonly selfClosing: boolean
  readonly end: number
}

interface CloseTag {
  readonly kind: 'close'
  readonly name: string
  readonly end: number
}

interface SkipTag {
  readonly kind: 'skip'
  readonly end: number
}

type TagToken = OpenTag | CloseTag | SkipTag | { readonly kind: 'malformed' }

/**
 * 把服务端清洗后的正文解析为受限 AST。
 * 只保留白名单标签与属性；未知标签剥壳保留文本，危险标签连内容丢弃，
 * 全程不产生可执行 HTML，最终由 Vue 以 VNode 渲染。
 */
export function parseAllowedHtml(html: string): readonly AllowedHtmlNode[] {
  if (typeof html !== 'string' || html.length === 0) return []

  const root: MutableElement = { tag: 'root', props: {}, children: [] }
  const stack: MutableElement[] = [root]
  let index = 0

  while (index < html.length) {
    const lt = html.indexOf('<', index)
    if (lt === -1) {
      appendText(currentParent(stack), html.slice(index))
      break
    }
    if (lt > index) appendText(currentParent(stack), html.slice(index, lt))

    const token = readTag(html, lt)
    if (token.kind === 'malformed') {
      // 不完整的 `<` 按普通文本处理，Vue 渲染时会转义。
      appendText(currentParent(stack), '<')
      index = lt + 1
      continue
    }

    index = token.end
    if (token.kind === 'skip') continue

    if (token.kind === 'close') {
      closeElement(stack, token.name)
      continue
    }

    openElement(stack, token)
  }

  return root.children.map(toAllowedNode)
}

/** 解析栈始终至少包含根节点；这里集中断言，避免每处使用都做空值分支。 */
function currentParent(stack: MutableElement[]): MutableElement {
  const parent = stack[stack.length - 1]
  if (!parent) throw new Error('HTML 解析栈异常：缺少父节点')
  return parent
}

function toAllowedNode(node: MutableNode): AllowedHtmlNode {
  if ('type' in node && node.type === 'text') {
    return Object.freeze({ type: 'text', text: node.text })
  }
  const element = node as MutableElement
  return Object.freeze({
    type: 'element',
    tag: element.tag,
    props: Object.freeze({ ...element.props }),
    children: Object.freeze(element.children.map(toAllowedNode)),
  })
}

function appendText(parent: MutableElement, raw: string): void {
  const text = decodeEntities(raw)
  if (text.length === 0) return
  const last = parent.children[parent.children.length - 1]
  if (last && 'type' in last && last.type === 'text') {
    parent.children[parent.children.length - 1] = { type: 'text', text: last.text + text }
    return
  }
  parent.children.push({ type: 'text', text })
}

function closeElement(stack: MutableElement[], name: string): void {
  if (VOID_TAGS.has(name)) return
  for (let position = stack.length - 1; position > 0; position -= 1) {
    if (stack[position]?.tag === name) {
      stack.length = position
      return
    }
  }
}

function openElement(stack: MutableElement[], token: OpenTag): void {
  const name = token.name
  if (DROP_WITH_CONTENT.has(name)) return

  const parent = currentParent(stack)
  if (!ALLOWED_TAGS.has(name)) {
    // 非白名单标签默认剥壳保留子内容；块级容器也按内联处理，不引入任意结构。
    return
  }

  // 不安全 URL 只移除对应属性，保留白名单标签本身：
  // 与后端 nh3 的输出一致（标签允许、属性被拒绝），避免两侧拒绝集合出现差异。
  const props = allowedProps(name, token.attrs)

  const element: MutableElement = { tag: name, props, children: [] }
  parent.children.push(element)
  if (token.selfClosing || VOID_TAGS.has(name)) return
  if (stack.length > MAX_NESTING_DEPTH) return
  stack.push(element)
}

function allowedProps(tag: string, attrs: Readonly<Record<string, string>>): Record<string, string> {
  const props: Record<string, string> = {}

  if (tag === 'a') {
    const href = safeRichTextHref(attrs.href)
    if (href) {
      props.href = href
      // 外部链接与 target=_blank 补 noopener/noreferrer，防止新窗口反向控制原页面。
      if (isExternalHttpHref(href) || attrs.target?.trim() === '_blank') {
        props.rel = 'noopener noreferrer'
      }
    }
    if (attrs.title) props.title = attrs.title
    if (attrs.target?.trim()) props.target = attrs.target.trim()
  } else if (tag === 'img') {
    const src = safeRichTextImageSrc(attrs.src)
    if (src) props.src = src
    if (attrs.alt) props.alt = attrs.alt
    const width = positiveInteger(attrs.width)
    const height = positiveInteger(attrs.height)
    if (width) props.width = String(width)
    if (height) props.height = String(height)
  } else if (tag === 'th' || tag === 'td') {
    const colspan = positiveInteger(attrs.colspan)
    const rowspan = positiveInteger(attrs.rowspan)
    if (colspan) props.colspan = String(Math.min(colspan, MAX_COLSPAN))
    if (rowspan) props.rowspan = String(Math.min(rowspan, MAX_COLSPAN))
  }

  return props
}

/**
 * 正文链接与后端 nh3 的 `url_schemes={http,https,mailto}` 对齐：
 * 允许站内单斜杠相对路径、http(s) 与 mailto；javascript/data/协议相对地址一律拒绝。
 * 区块配置链接仍使用更严格的 `@cms/blocks` safeHref（仅 https/站内），两者边界不同。
 */
export function safeRichTextHref(value: string | undefined): string | undefined {
  const trimmed = value?.trim() ?? ''
  if (!trimmed || hasUnsafeUrlCharacters(trimmed)) return undefined
  if (trimmed.startsWith('//')) return undefined
  if (trimmed.startsWith('/')) return trimmed

  try {
    const url = new URL(trimmed)
    if (url.protocol !== 'http:' && url.protocol !== 'https:' && url.protocol !== 'mailto:') {
      return undefined
    }
    return trimmed
  } catch {
    return undefined
  }
}

/**
 * 正文图片与后端 `attribute_filter` 对齐：仅站内路径与 https 绝对地址；
 * 拒绝 http、data、协议相对地址、带凭证与非 https scheme 的 src。
 */
export function safeRichTextImageSrc(value: string | undefined): string | undefined {
  const trimmed = value?.trim() ?? ''
  if (!trimmed || hasUnsafeUrlCharacters(trimmed)) return undefined

  let decoded = trimmed
  try {
    decoded = decodeURIComponent(trimmed)
  } catch {
    // 非法百分号编码按原始值继续校验，解析失败不会放行任何 scheme。
  }
  // 后端先 unquote 再判定：解码后的反斜杠、控制字符与协议相对地址都必须拒绝。
  if (hasUnsafeUrlCharacters(decoded) || decoded.startsWith('//')) return undefined
  if (decoded.startsWith('/')) return trimmed

  try {
    const url = new URL(decoded)
    if (url.protocol !== 'https:' || !url.hostname) return undefined
    if (url.username || url.password) return undefined
    return trimmed
  } catch {
    return undefined
  }
}

/** 反斜杠与控制字符可能在不同 URL 解析器里改变实际目标，直接拒绝。 */
function hasUnsafeUrlCharacters(value: string): boolean {
  if (value.includes('\\')) return true
  for (const character of value) {
    if (character.codePointAt(0)! < 0x20) return true
  }
  return false
}

function isExternalHttpHref(value: string): boolean {
  return /^https?:\/\//i.test(value)
}

function positiveInteger(value: string | undefined): number | undefined {
  if (!value || !/^\d+$/.test(value)) return undefined
  const parsed = Number(value)
  return parsed > 0 ? parsed : undefined
}

function readTag(html: string, start: number): TagToken {
  if (html.startsWith('<!--', start)) {
    const close = html.indexOf('-->', start + 4)
    return { kind: 'skip', end: close === -1 ? html.length : close + 3 }
  }
  if (html.startsWith('<!', start) || html.startsWith('<?', start)) {
    const close = html.indexOf('>', start + 2)
    return { kind: 'skip', end: close === -1 ? html.length : close + 1 }
  }

  const isClosing = html.startsWith('</', start)
  const nameStart = start + (isClosing ? 2 : 1)
  const nameMatch = /^[a-zA-Z][a-zA-Z0-9]*/.exec(html.slice(nameStart))
  if (!nameMatch) return { kind: 'malformed' }

  const name = nameMatch[0].toLowerCase()
  const contentStart = nameStart + nameMatch[0].length
  const tagEnd = findTagEnd(html, contentStart)
  if (tagEnd === -1) return { kind: 'malformed' }

  if (isClosing) return { kind: 'close', name, end: tagEnd + 1 }

  const inner = html.slice(contentStart, tagEnd)
  const selfClosing = /\/\s*$/.test(inner)
  const attrs = parseAttributes(selfClosing ? inner.replace(/\/\s*$/, '') : inner)

  if (DROP_WITH_CONTENT.has(name) && !selfClosing && !DROP_VOID_TAGS.has(name)) {
    return { kind: 'open', name, attrs, selfClosing, end: skipDroppedContent(html, name, tagEnd + 1) }
  }

  return { kind: 'open', name, attrs, selfClosing, end: tagEnd + 1 }
}

/** 找到引号外的 `>`，避免属性值里的 `>` 提前结束标签。 */
function findTagEnd(html: string, from: number): number {
  let quote: string | undefined
  for (let index = from; index < html.length; index += 1) {
    const character = html[index]
    if (quote) {
      if (character === quote) quote = undefined
      continue
    }
    if (character === '"' || character === "'") {
      quote = character
      continue
    }
    if (character === '>') return index
  }
  return -1
}

/** 危险标签连同内容跳过；找不到闭合标签时丢弃剩余内容。 */
function skipDroppedContent(html: string, name: string, from: number): number {
  const closing = new RegExp(`</${name}(?:\\s[^>]*)?>`, 'i')
  const match = closing.exec(html.slice(from))
  return match ? from + match.index + match[0].length : html.length
}

function parseAttributes(source: string): Record<string, string> {
  const attrs: Record<string, string> = {}
  let index = 0

  while (index < source.length) {
    while (index < source.length && isWhitespace(source[index])) index += 1
    if (index >= source.length) break

    const nameStart = index
    while (index < source.length && !/[\s=/>]/.test(source[index] ?? '')) index += 1
    const name = source.slice(nameStart, index).toLowerCase()
    if (!name) {
      index += 1
      continue
    }

    while (index < source.length && isWhitespace(source[index])) index += 1
    let value = ''
    if (source[index] === '=') {
      index += 1
      while (index < source.length && isWhitespace(source[index])) index += 1
      const parsed = readAttributeValue(source, index)
      value = parsed.value
      index = parsed.end
    }

    if (!(name in attrs)) attrs[name] = decodeEntities(value)
  }

  return attrs
}

function isWhitespace(character: string | undefined): boolean {
  return character !== undefined && /\s/.test(character)
}

/** 属性值支持双引号、单引号与不带引号三种写法；返回解析后的结束位置。 */
function readAttributeValue(source: string, start: number): { value: string; end: number } {
  const quote = source[start]
  if (quote === '"' || quote === "'") {
    let index = start + 1
    const valueStart = index
    while (index < source.length && source[index] !== quote) index += 1
    return { value: source.slice(valueStart, index), end: index < source.length ? index + 1 : index }
  }

  let index = start
  while (index < source.length && !/[\s>]/.test(source[index] ?? '')) index += 1
  return { value: source.slice(start, index), end: index }
}

export function decodeEntities(text: string): string {
  return text.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (match, entity: string) => {
    if (entity.startsWith('#')) {
      const isHex = entity[1] === 'x' || entity[1] === 'X'
      const codePoint = Number.parseInt(entity.slice(isHex ? 2 : 1), isHex ? 16 : 10)
      if (!Number.isInteger(codePoint) || codePoint <= 0 || codePoint > 0x10ffff) return match
      return String.fromCodePoint(codePoint)
    }
    return NAMED_ENTITIES[entity.toLowerCase()] ?? match
  })
}

/** 把受限 AST 渲染为 Vue VNode；文本由 Vue 统一转义。 */
export function renderAllowedHtml(html: string): (VNode | string)[] {
  return parseAllowedHtml(html).map(renderNode)
}

function renderNode(node: AllowedHtmlNode): VNode | string {
  if (node.type === 'text') return node.text
  return h(node.tag, node.props, node.children.map(renderNode))
}

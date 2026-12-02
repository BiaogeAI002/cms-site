import { readFile, readdir, stat } from 'node:fs/promises'
import path from 'node:path'
import * as fontkit from 'fontkit'

/**
 * 构建期字形校验：公开站点只内置 Noto Sans SC 子集，发布快照或页面文案出现
 * 子集外字符时会显示系统 fallback 字形，破坏视觉回归与跨环境一致性。
 * 因此 prerender 写完全部 HTML 后，对每个字重逐一检查可见文本是否都在 cmap 内，
 * 缺字直接让构建失败，并提示重新生成子集。
 */
export class FontCoverageError extends Error {
  constructor(message) {
    super(message)
    this.name = 'FontCoverageError'
  }
}

/** 各字重必须与 styles.css 的 @font-face 声明一致。 */
export const REQUIRED_FONT_FILES = Object.freeze([
  'noto-sans-sc-regular.woff2',
  'noto-sans-sc-bold.woff2',
])

const NAMED_ENTITIES = Object.freeze({
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  copy: '©',
  reg: '®',
  middot: '·',
  hellip: '…',
  mdash: '—',
  ndash: '–',
  lsquo: '‘',
  rsquo: '’',
  ldquo: '“',
  rdquo: '”',
  laquo: '«',
  raquo: '»',
})

/** 去掉脚本/样式/注释与标签，只保留用户可见的文本节点。 */
export function stripHtmlToText(html) {
  return String(html)
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&(?:#(\d+)|#x([0-9a-f]+)|([a-z][a-z0-9]+));/gi, (entity, decimal, hex, name) => {
      if (decimal) return safeCodePoint(Number(decimal), entity)
      if (hex) return safeCodePoint(Number.parseInt(hex, 16), entity)
      return NAMED_ENTITIES[name.toLowerCase()] ?? entity
    })
}

function safeCodePoint(value, fallback) {
  try {
    return Number.isInteger(value) && value >= 0 && value <= 0x10ffff
      ? String.fromCodePoint(value)
      : fallback
  } catch {
    return fallback
  }
}

/** page-data.json 的字符串（含 bodyHtml）在 hydration 后同样可见，一并纳入校验。 */
export function collectJsonText(value, target = new Set()) {
  if (typeof value === 'string') {
    target.add(stripHtmlToText(value))
  } else if (Array.isArray(value)) {
    for (const item of value) collectJsonText(item, target)
  } else if (value && typeof value === 'object') {
    for (const item of Object.values(value)) collectJsonText(item, target)
  }
  return target
}

/** 只统计实际占位的字符：空白、控制字符与代理区不参与字形校验。 */
export function textCodepoints(texts) {
  const codepoints = new Set()
  for (const text of texts) {
    for (const char of text) {
      const code = char.codePointAt(0)
      if (code === undefined || code < 0x20 || code === 0x7f) continue
      if (code >= 0xd800 && code <= 0xdfff) continue
      if (/\s/u.test(char)) continue
      codepoints.add(code)
    }
  }
  return codepoints
}

/** 用 fontkit 读取 woff2 的 cmap；characterSet 覆盖字体实际可渲染的码位。 */
export async function readFontCoverage(fontPath) {
  const font = await fontkit.open(fontPath)
  return new Set(font.characterSet ?? [])
}

async function listFiles(dir, predicate, result = []) {
  const entries = await readdir(dir, { withFileTypes: true })
  for (const entry of entries) {
    const entryPath = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      await listFiles(entryPath, predicate, result)
    } else if (predicate(entry.name)) {
      result.push(entryPath)
    }
  }
  return result
}

/** 收集构建产物中全部页面的可见文本与 page-data 字符串。 */
export async function collectBuiltTexts(outDir) {
  const texts = new Set()
  const htmlFiles = await listFiles(outDir, (name) => name.endsWith('.html'))
  const pageDataFiles = await listFiles(outDir, (name) => name === 'page-data.json')

  for (const filePath of htmlFiles) {
    texts.add(stripHtmlToText(await readFile(filePath, 'utf8')))
  }
  for (const filePath of pageDataFiles) {
    let parsed
    try {
      parsed = JSON.parse(await readFile(filePath, 'utf8'))
    } catch {
      throw new FontCoverageError(`page-data.json 无法解析：${path.relative(outDir, filePath)}`)
    }
    collectJsonText(parsed, texts)
  }
  return texts
}

/**
 * 校验构建产物中的每个字符都在所有内置字重的 cmap 内。
 * `loadCoverage` 仅用于单测注入；生产路径直接读取 dist/fonts 下的 woff2。
 */
export async function verifyFontCoverage(
  outDir,
  { requireFonts = false, loadCoverage = readFontCoverage } = {},
) {
  const fontDir = path.join(outDir, 'fonts')
  const fontDirExists = await stat(fontDir).then((info) => info.isDirectory()).catch(() => false)
  if (!fontDirExists) {
    if (requireFonts) {
      throw new FontCoverageError('构建产物缺少 fonts/ 目录，无法校验字形覆盖')
    }
    return { checked: false, reason: 'no-fonts-directory' }
  }

  const fonts = []
  for (const fileName of REQUIRED_FONT_FILES) {
    const fontPath = path.join(fontDir, fileName)
    const info = await stat(fontPath).catch(() => undefined)
    if (!info?.isFile()) {
      throw new FontCoverageError(
        `构建产物缺少字体 ${fileName}；请从 site/public/fonts 补齐后重新构建`,
      )
    }
    fonts.push({
      fileName,
      sizeBytes: info.size,
      coverage: await loadCoverage(fontPath),
    })
  }

  const texts = await collectBuiltTexts(outDir)
  const codepoints = textCodepoints(texts)
  const failures = []
  for (const font of fonts) {
    const missing = [...codepoints].filter((code) => !font.coverage.has(code)).sort((a, b) => a - b)
    if (missing.length > 0) failures.push({ fileName: font.fileName, missing })
  }

  if (failures.length > 0) {
    const details = failures
      .map(({ fileName, missing }) => {
        const sample = missing.slice(0, 30).map((code) => `U+${code.toString(16).toUpperCase().padStart(4, '0')}`)
        return `${fileName} 缺 ${missing.length} 个字形：${sample.join(' ')}`
      })
      .join('；')
    throw new FontCoverageError(
      `字体子集不覆盖构建产物可见文本（${details}）。` +
        '请执行 `cd web/site && python3 scripts/build-fonts.py` 重新生成子集后构建；' +
        '新增发布内容时也必须重新生成。',
    )
  }

  return {
    checked: true,
    textCount: texts.size,
    codepointCount: codepoints.size,
    fonts: fonts.map(({ fileName, sizeBytes, coverage }) => ({
      fileName,
      sizeBytes,
      codepointCount: coverage.size,
    })),
  }
}

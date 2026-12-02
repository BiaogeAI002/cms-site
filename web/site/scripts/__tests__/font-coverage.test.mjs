// @vitest-environment node
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import {
  collectBuiltTexts,
  collectJsonText,
  FontCoverageError,
  readFontCoverage,
  stripHtmlToText,
  textCodepoints,
  verifyFontCoverage,
} from '../font-coverage.mjs'

const scriptDir = path.dirname(fileURLToPath(import.meta.url))
const siteDir = path.resolve(scriptDir, '../..')

const tempDirs = []

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

async function createDist({ html = '<p>正文</p>', pageData = { path: '/', title: '正文' }, fonts = true } = {}) {
  const dir = await mkdtemp(path.join(tmpdir(), 'cms-font-coverage-'))
  tempDirs.push(dir)
  await writeFile(path.join(dir, 'index.html'), html, 'utf8')
  await writeFile(path.join(dir, 'page-data.json'), JSON.stringify(pageData), 'utf8')
  if (fonts) {
    await mkdir(path.join(dir, 'fonts'), { recursive: true })
    await writeFile(path.join(dir, 'fonts/noto-sans-sc-regular.woff2'), 'fake')
    await writeFile(path.join(dir, 'fonts/noto-sans-sc-bold.woff2'), 'fake')
  }
  return dir
}

const coverageOf = (codepoints) => async () => new Set(codepoints)

describe('构建产物可见文本提取', () => {
  it('移除脚本、样式、注释与标签并解码实体', () => {
    const text = stripHtmlToText(
      '<h1>标题&amp;说明</h1><script>alert(1)</script><style>p{color:red}</style>' +
        '<!-- 注释 --><p>正文&nbsp;文本</p>',
    )

    expect(text).toContain('标题&说明')
    expect(text).toContain('正文 文本')
    expect(text).not.toContain('alert')
    expect(text).not.toContain('color:red')
    expect(text).not.toContain('注释')
  })

  it('page-data 的嵌套字符串（含 bodyHtml）参与校验', async () => {
    const dir = await createDist({
      pageData: {
        path: '/article',
        article: { bodyHtml: '<p>正文 <strong>加粗</strong></p>', title: '标题' },
        tags: [{ name: '标签' }],
      },
    })

    const texts = await collectBuiltTexts(dir)

    expect([...texts].join('')).toContain('正文')
    expect([...texts].join('')).toContain('加粗')
    expect([...texts].join('')).not.toContain('<strong>')
  })

  it('只统计占位字符，跳过空白与控制字符', () => {
    expect([...textCodepoints(['a b\n\tc\u0007', '中文'])]).toEqual(
      expect.arrayContaining(['a'.codePointAt(0), 'b'.codePointAt(0), 'c'.codePointAt(0), '中'.codePointAt(0), '文'.codePointAt(0)]),
    )
  })
})

describe('字体覆盖门禁', () => {
  it('全部可见字符被两个字重覆盖时通过', async () => {
    const dir = await createDist()
    const result = await verifyFontCoverage(dir, {
      requireFonts: true,
      loadCoverage: coverageOf([...'正文/'].map((char) => char.codePointAt(0))),
    })

    expect(result.checked).toBe(true)
    expect(result.codepointCount).toBe(3)
    expect(result.fonts).toHaveLength(2)
  })

  it('缺字时失败并指出字体文件与重新生成命令', async () => {
    const dir = await createDist()
    const regular = new Set([...'正文/'].map((char) => char.codePointAt(0)))
    const bold = new Set([...'文/'].map((char) => char.codePointAt(0)))

    await expect(
      verifyFontCoverage(dir, {
        requireFonts: true,
        loadCoverage: async (fontPath) =>
          fontPath.endsWith('regular.woff2') ? regular : bold,
      }),
    ).rejects.toThrow(FontCoverageError)
    await expect(
      verifyFontCoverage(dir, {
        requireFonts: true,
        loadCoverage: async (fontPath) =>
          fontPath.endsWith('regular.woff2') ? regular : bold,
      }),
    ).rejects.toThrow(/noto-sans-sc-bold\.woff2 缺 1 个字形.*build-fonts\.py/s)
  })

  it('真实构建缺少字体目录时失败，单测临时目录可跳过', async () => {
    const dir = await createDist({ fonts: false })

    await expect(verifyFontCoverage(dir, { requireFonts: true })).rejects.toThrow(/fonts\//)
    await expect(verifyFontCoverage(dir, { requireFonts: false })).resolves.toEqual({
      checked: false,
      reason: 'no-fonts-directory',
    })
  })

  it('字体目录缺少声明文件时失败', async () => {
    const dir = await createDist()
    await rm(path.join(dir, 'fonts/noto-sans-sc-bold.woff2'))

    await expect(
      verifyFontCoverage(dir, { requireFonts: true, loadCoverage: coverageOf([]) }),
    ).rejects.toThrow(/缺少字体 noto-sans-sc-bold\.woff2/)
  })

  it('仓库字体实际覆盖 fixture 的全部字符串', async () => {
    const fixture = JSON.parse(
      await readFile(path.join(siteDir, 'fixtures/demo-release.json'), 'utf8'),
    )
    const texts = collectJsonText(fixture)
    const codepoints = textCodepoints(texts)

    for (const fileName of ['noto-sans-sc-regular.woff2', 'noto-sans-sc-bold.woff2']) {
      const coverage = await readFontCoverage(path.join(siteDir, 'public/fonts', fileName))
      const missing = [...codepoints].filter((code) => !coverage.has(code))
      expect(missing, `${fileName} 缺字`).toEqual([])
      // README 记录子集为 800 个码位；低于该值说明重新生成时丢了基础字符集合。
      expect(coverage.size, `${fileName} 码位不足`).toBeGreaterThanOrEqual(800)
    }
  })
})

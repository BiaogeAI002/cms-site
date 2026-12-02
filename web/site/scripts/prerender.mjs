import { readFile, rm, writeFile, mkdir, stat } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { verifyFontCoverage } from './font-coverage.mjs'

// 构建期预渲染：把 SSR bundle 的每个路由写回 client build 生成的模板，
// 同时产出 page-data.json、sitemap、robots 与 redirects，失败时以非 0 退出。
const siteDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

export const SEO_HEAD_MARKER = '<!--cms-seo-head-->'
export const APP_HTML_MARKER = '<!--app-html-->'

export function combineDocument(template, { html, head, locale }) {
  if (!template.includes(SEO_HEAD_MARKER) || !template.includes(APP_HTML_MARKER)) {
    throw new Error(
      `预渲染失败：模板缺少 ${SEO_HEAD_MARKER} 或 ${APP_HTML_MARKER} 占位标记`,
    )
  }

  // 必须用函数替换：字符串替换会把标题/正文里的 $&、$'、$` 当成替换模式，
  // 导致内容被模板片段替换而破坏 HTML。
  const withHead = template.replace(SEO_HEAD_MARKER, () => head).replace(APP_HTML_MARKER, () => html)
  if (!locale) return withHead
  return withHead.replace(/<html lang="[^"]*"/, () => `<html lang="${escapeAttribute(locale)}"`)
}

function escapeAttribute(value) {
  return String(value).replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;')
}

/** 输出全部内容路由、404、sitemap、robots 与 redirects，并在写完后校验产物完整性。 */
export async function writeSite({ template, outDir, build, log = () => {} }) {
  const routes = await build.listRoutes()
  const written = []

  for (const route of routes) {
    const rendered = await build.renderRoute(route)
    const routeDir = route === '/' ? outDir : path.join(outDir, route.replace(/^\//, ''))
    await mkdir(routeDir, { recursive: true })
    await writeFile(path.join(routeDir, 'index.html'), combineDocument(template, rendered), 'utf8')
    await writeFile(
      path.join(routeDir, 'page-data.json'),
      `${JSON.stringify(rendered.pageData)}\n`,
      'utf8',
    )
    written.push(route)
  }

  const notFound = await build.renderNotFound()
  await writeFile(path.join(outDir, '404.html'), combineDocument(template, notFound), 'utf8')
  await writeFile(path.join(outDir, 'sitemap.xml'), await build.renderSitemap(), 'utf8')
  await writeFile(path.join(outDir, 'robots.txt'), await build.renderRobots(), 'utf8')
  await writeFile(path.join(outDir, 'redirects.json'), await build.renderRedirects(), 'utf8')

  await verifyArtifacts(outDir, routes)
  log(`[site] SSG 产出 ${written.length} 个页面、404、sitemap.xml、robots.txt、redirects.json`)
  return { routes: written }
}

/** 只匹配 localhost 的 URL 形式；正文里提到 localhost 不应当让构建失败。 */
const LOCALHOST_URL_PATTERN = /(?:https?:)?\/\/localhost(?::\d+)?(?:[/?#]|$)/i

async function verifyArtifacts(outDir, routes) {
  const required = ['404.html', 'sitemap.xml', 'robots.txt', 'redirects.json']
  for (const route of routes) {
    const routeDir = route === '/' ? outDir : path.join(outDir, route.replace(/^\//, ''))
    required.push(path.relative(outDir, path.join(routeDir, 'index.html')))
    required.push(path.relative(outDir, path.join(routeDir, 'page-data.json')))
  }

  for (const relativePath of required) {
    const filePath = path.join(outDir, relativePath)
    const info = await stat(filePath).catch(() => undefined)
    if (!info || info.size === 0) {
      throw new Error(`构建产物缺失或为空：${relativePath}`)
    }
  }

  const sitemap = await readFile(path.join(outDir, 'sitemap.xml'), 'utf8')
  if (!sitemap.includes('<urlset') || !sitemap.includes('<loc>')) {
    throw new Error('构建产物 sitemap.xml 结构不完整')
  }
  if (LOCALHOST_URL_PATTERN.test(sitemap)) {
    throw new Error('构建产物 sitemap.xml 含 localhost 地址')
  }
  const robots = await readFile(path.join(outDir, 'robots.txt'), 'utf8')
  if (!robots.includes('Sitemap: https')) {
    throw new Error('构建产物 robots.txt 缺少 sitemap 绝对地址')
  }
  if (LOCALHOST_URL_PATTERN.test(robots)) {
    throw new Error('构建产物 robots.txt 含 localhost 地址')
  }
  const redirects = JSON.parse(await readFile(path.join(outDir, 'redirects.json'), 'utf8'))
  if (!Array.isArray(redirects)) {
    throw new Error('构建产物 redirects.json 必须是数组')
  }

  for (const route of routes) {
    const routeDir = route === '/' ? outDir : path.join(outDir, route.replace(/^\//, ''))
    const html = await readFile(path.join(routeDir, 'index.html'), 'utf8')
    if (!html.includes('<title>') || !html.includes('rel="canonical"')) {
      throw new Error(`页面 ${route} 缺少 title 或 canonical`)
    }
    if (LOCALHOST_URL_PATTERN.test(html)) {
      throw new Error(`页面 ${route} 含 localhost 硬编码地址`)
    }
  }
}

export async function loadBuild(serverEntryPath) {
  const module = await import(pathToFileURL(serverEntryPath).href)
  if (typeof module.createSiteBuildForProject !== 'function') {
    throw new Error(`SSR 入口 ${serverEntryPath} 未导出 createSiteBuildForProject`)
  }
  return module.createSiteBuildForProject()
}

async function main() {
  const distDir = process.env.CMS_SITE_DIST_DIR
    ? path.resolve(process.env.CMS_SITE_DIST_DIR)
    : path.join(siteDir, 'dist')
  const template = await readFile(path.join(distDir, 'index.html'), 'utf8')
  const build = await loadBuild(path.join(distDir, 'server/entry-server.js'))
  await writeSite({ template, outDir: distDir, build, log: console.info })

  // 构建期字形门禁：内置字体子集必须覆盖所有页面可见文本，缺字直接失败。
  // 单测通过 CMS_SITE_DIST_DIR 指向临时目录且不复制字体，此时跳过；真实构建强制要求字体存在。
  const coverage = await verifyFontCoverage(distDir, {
    requireFonts: process.env.CMS_SITE_DIST_DIR === undefined,
  })
  if (coverage.checked) {
    console.info(
      `[site] 字体覆盖校验通过：${coverage.codepointCount} 个可见字符 × ${coverage.fonts.length} 个字重`,
    )
  }

  await rm(path.join(distDir, 'server'), { recursive: true, force: true })
  console.info('[site] SSG 预渲染完成：dist/')
}

const isDirectRun = process.argv[1]
  ? pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url
  : false

if (isDirectRun) {
  main().catch((error) => {
    console.error('[site] SSG 构建失败：', error)
    process.exitCode = 1
  })
}

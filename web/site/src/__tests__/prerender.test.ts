// @vitest-environment node
import { spawnSync } from 'node:child_process'
import { cp, mkdtemp, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'

const siteDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const scriptPath = path.join(siteDir, 'scripts/prerender.mjs')

const TEMPLATE = [
  '<!doctype html>',
  '<html lang="zh-CN">',
  '  <head><meta charset="utf-8"><!--cms-seo-head--></head>',
  '  <body><div id="app"><!--app-html--></div></body>',
  '</html>',
].join('\n')

const tempDirs: string[] = []

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

async function createTempSite(options: { template?: string; serverModule?: string } = {}): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), 'cms-site-prerender-'))
  tempDirs.push(dir)
  await writeFile(path.join(dir, 'package.json'), '{"type":"module"}\n', 'utf8')
  if (options.template !== undefined) {
    await writeFile(path.join(dir, 'index.html'), options.template, 'utf8')
  }
  if (options.serverModule !== undefined) {
    await mkdir(path.join(dir, 'server'), { recursive: true })
    await writeFile(path.join(dir, 'server/entry-server.js'), options.serverModule, 'utf8')
  }
  return dir
}

function fakeServerModule(
  sitemap = '<urlset><url><loc>https://cms.example.com/</loc></url></urlset>',
  withCanonical = true,
  canonicalBase = 'https://cms.example.com',
): string {
  const canonical = withCanonical
    ? ` + '<link rel="canonical" href="${canonicalBase}' + (route === '/' ? '/' : route) + '" />'`
    : ''
  return `
// 覆盖字符串替换的特殊片段：$&、$'、$ + 反引号、& 与单引号。
const SPECIALS = '$& ' + '$' + String.fromCharCode(96) + " $' & '单引号'"
function page(route) {
  return {
    path: route,
    html: '<main data-route="' + route + '">正文 ' + route + ' ' + SPECIALS + ' localhost 只是正文词</main>',
    head: '<title>页面 ' + route + ' ' + SPECIALS + '</title>'${canonical},
    pageData: { kind: route === '/' ? 'home' : 'page', path: route, title: '页面', blocks: [], data: {} },
    locale: 'zh-CN',
  }
}
export async function createSiteBuildForProject() {
  return {
    async listRoutes() { return ['/', '/about'] },
    async renderRoute(route) { return page(route) },
    async renderNotFound() {
      return {
        path: '/404',
        html: '<main data-page="not-found">404</main>',
        head: '<title>页面未找到</title>',
        pageData: { kind: 'not-found', path: '/404', title: '页面未找到', blocks: [], data: {} },
        locale: 'zh-CN',
      }
    },
    async renderSitemap() { return '<?xml version="1.0" encoding="UTF-8"?>${sitemap}' },
    async renderRobots() { return 'User-agent: *\\nSitemap: https://cms.example.com/sitemap.xml\\n' },
    async renderRedirects() { return '[]\\n' },
  }
}
`
}

function runPrerender(dir: string) {
  return spawnSync(process.execPath, [scriptPath], {
    env: { ...process.env, CMS_SITE_DIST_DIR: dir },
    encoding: 'utf8',
  })
}

describe('SSG 预渲染脚本', () => {
  it('输出页面、page-data、404 与 SEO 文件并清理 SSR 临时目录', async () => {
    const dir = await createTempSite({ template: TEMPLATE, serverModule: fakeServerModule() })

    const result = runPrerender(dir)

    expect(result.status, result.stderr).toBe(0)
    const home = await readFile(path.join(dir, 'index.html'), 'utf8')
    const specialText = "$& $` $' & '单引号'"
    expect(home).toContain(`<title>页面 / ${specialText}</title>`)
    expect(home).toContain('rel="canonical" href="https://cms.example.com/"')
    expect(home).toContain(`<main data-route="/">正文 / ${specialText} localhost 只是正文词</main>`)

    const about = await readFile(path.join(dir, 'about/index.html'), 'utf8')
    expect(about).toContain(`<main data-route="/about">正文 /about ${specialText}`)
    const pageData = JSON.parse(await readFile(path.join(dir, 'about/page-data.json'), 'utf8'))
    expect(pageData.kind).toBe('page')

    expect(await readFile(path.join(dir, '404.html'), 'utf8')).toContain('data-page="not-found"')
    expect(await readFile(path.join(dir, 'sitemap.xml'), 'utf8')).toContain('<urlset>')
    expect(await readFile(path.join(dir, 'robots.txt'), 'utf8')).toContain('Sitemap: https://')
    expect(JSON.parse(await readFile(path.join(dir, 'redirects.json'), 'utf8'))).toEqual([])
    await expect(stat(path.join(dir, 'server'))).rejects.toThrow()
  })

  it('页面正文提到 localhost 不会误杀构建', async () => {
    const dir = await createTempSite({ template: TEMPLATE, serverModule: fakeServerModule() })

    const result = runPrerender(dir)

    expect(result.status, result.stderr).toBe(0)
  })

  it('SEO head 中出现 localhost URL 时以非 0 退出', async () => {
    const dir = await createTempSite({
      template: TEMPLATE,
      serverModule: fakeServerModule(undefined, true, 'http://localhost:5174'),
    })

    const result = runPrerender(dir)

    expect(result.status).toBe(1)
    expect(result.stderr).toContain('localhost')
  })

  it('构建产物可见文本缺字时以非 0 退出', async () => {
    const dir = await createTempSite({
      template: TEMPLATE,
      serverModule: fakeServerModule().replace('正文 ', '龘正文 '),
    })
    // 龘（U+9F98）不在当前内容子集中；复制真实字体后触发字形门禁。
    await cp(path.join(siteDir, 'public/fonts'), path.join(dir, 'fonts'), { recursive: true })

    const result = runPrerender(dir)

    expect(result.status).toBe(1)
    expect(result.stderr).toContain('字体子集不覆盖构建产物可见文本')
    expect(result.stderr).toContain('U+9F98')
  })

  it('字体覆盖齐全时构建通过', async () => {
    // 测试桩正文只使用子集覆盖的字符（页面/未找到），避免用演示文案之外的字形触发门禁。
    const serverModule = fakeServerModule()
      .replaceAll('正文', '页面')
      .replaceAll('单引号', '页面')
      .replace('localhost 只是页面词', 'localhost')
    const dir = await createTempSite({ template: TEMPLATE, serverModule })
    await cp(path.join(siteDir, 'public/fonts'), path.join(dir, 'fonts'), { recursive: true })

    const result = runPrerender(dir)

    expect(result.status, result.stderr).toBe(0)
    expect(result.stdout).toContain('字体覆盖校验通过')
  })

  it('模板缺失时以非 0 退出', async () => {
    const dir = await createTempSite({ serverModule: fakeServerModule() })

    const result = runPrerender(dir)

    expect(result.status).toBe(1)
    expect(result.stderr).toContain('SSG 构建失败')
  })

  it('SSR 入口缺失时以非 0 退出', async () => {
    const dir = await createTempSite({ template: TEMPLATE })

    const result = runPrerender(dir)

    expect(result.status).toBe(1)
    expect(result.stderr).toContain('SSG 构建失败')
  })

  it('模板缺少 SEO 标记时以非 0 退出', async () => {
    const dir = await createTempSite({
      template: '<!doctype html><html><head></head><body><!--app-html--></body></html>',
      serverModule: fakeServerModule(),
    })

    const result = runPrerender(dir)

    expect(result.status).toBe(1)
    expect(result.stderr).toContain('缺少')
  })

  it('sitemap 结构不完整时以非 0 退出', async () => {
    const dir = await createTempSite({
      template: TEMPLATE,
      serverModule: fakeServerModule('<empty></empty>'),
    })

    const result = runPrerender(dir)

    expect(result.status).toBe(1)
    expect(result.stderr).toContain('sitemap.xml 结构不完整')
  })

  it('页面缺少 canonical 时以非 0 退出', async () => {
    const dir = await createTempSite({
      template: TEMPLATE,
      serverModule: fakeServerModule(undefined, false),
    })

    const result = runPrerender(dir)

    expect(result.status).toBe(1)
    expect(result.stderr).toContain('缺少 title 或 canonical')
  })
})

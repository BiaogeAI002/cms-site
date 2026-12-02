// @vitest-environment node
import { spawnSync } from 'node:child_process'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import {
  expectedPageDataKind,
  parseReleaseManifest,
  ReleaseManifestError,
  verifyBuiltManifest,
} from '../release-manifest.mjs'
import { collectBuiltHtmlRoutes, htmlRouteFromFile } from '../verify-release-manifest.mjs'

const scriptDir = path.dirname(fileURLToPath(import.meta.url))
const cliPath = path.resolve(scriptDir, '../verify-release-manifest.mjs')
const tempDirs = []

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

const validManifest = {
  release_id: 'release-1',
  items: [
    {
      resource_type: 'page',
      resource_id: 'page-1',
      revision_id: 'rev-1',
      path: '/',
    },
    {
      resource_type: 'page',
      resource_id: 'page-2',
      revision_id: 'rev-2',
      path: '/about',
    },
    {
      resource_type: 'article',
      resource_id: 'article-1',
      revision_id: 'rev-3',
      path: '/articles/hello',
    },
  ],
}

const entries = [
  { routePath: '/', pageDataPath: '/', kind: 'home', hasHtml: true },
  { routePath: '/about', pageDataPath: '/about', kind: 'page', hasHtml: true },
  { routePath: '/articles', pageDataPath: '/articles', kind: 'channel', hasHtml: true },
  { routePath: '/articles/hello', pageDataPath: '/articles/hello', kind: 'article', hasHtml: true },
]
const htmlRoutes = ['/', '/about', '/articles', '/articles/hello']

async function createDist() {
  const dir = await mkdtemp(path.join(tmpdir(), 'cms-release-manifest-'))
  tempDirs.push(dir)
  const files = {
    'index.html': '<title>首页</title>',
    'page-data.json': JSON.stringify({ kind: 'home', path: '/' }),
    'about/index.html': '<title>关于</title>',
    'about/page-data.json': JSON.stringify({ kind: 'page', path: '/about' }),
    'articles/index.html': '<title>动态</title>',
    'articles/page-data.json': JSON.stringify({ kind: 'channel', path: '/articles' }),
    'articles/hello/index.html': '<title>文章</title>',
    'articles/hello/page-data.json': JSON.stringify({ kind: 'article', path: '/articles/hello' }),
    '404.html': '<title>404</title>',
  }
  for (const [relative, content] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(dir, relative)), { recursive: true })
    await writeFile(path.join(dir, relative), content, 'utf8')
  }
  return dir
}

function runCli(args) {
  return spawnSync(process.execPath, [cliPath, ...args], { encoding: 'utf8' })
}

describe('M3 manifest 解析', () => {
  it('接受 M3 输出的 release_id/items 结构', () => {
    const manifest = parseReleaseManifest(validManifest)

    expect(manifest.releaseId).toBe('release-1')
    expect(manifest.items).toHaveLength(3)
    expect(manifest.items[2]).toEqual({
      resourceType: 'article',
      resourceId: 'article-1',
      revisionId: 'rev-3',
      path: '/articles/hello',
    })
  })

  it('拒绝缺失字段、非法资源类型与路径', () => {
    expect(() => parseReleaseManifest(null)).toThrow(ReleaseManifestError)
    expect(() => parseReleaseManifest({ items: [] })).toThrow(/release_id/)
    expect(() => parseReleaseManifest({ release_id: 'r' })).toThrow(/items/)
    expect(() =>
      parseReleaseManifest({
        release_id: 'r',
        items: [{ resource_type: 'channel', resource_id: '1', revision_id: '2', path: '/c' }],
      }),
    ).toThrow(/page\/article/)
    expect(() =>
      parseReleaseManifest({
        release_id: 'r',
        items: [{ resource_type: 'page', resource_id: '', revision_id: '2', path: '/a' }],
      }),
    ).toThrow(/resource_id/)
    expect(() =>
      parseReleaseManifest({
        release_id: 'r',
        items: [{ resource_type: 'page', resource_id: '1', revision_id: '2', path: 'a' }],
      }),
    ).toThrow(/站点路径/)
    expect(() =>
      parseReleaseManifest({
        release_id: 'r',
        items: [{ resource_type: 'page', resource_id: '1', revision_id: '2', path: '/a/' }],
      }),
    ).toThrow(/斜杠结尾/)
  })

  it('拒绝重复路径与非 page 占用根路径', () => {
    expect(() =>
      parseReleaseManifest({
        release_id: 'r',
        items: [
          { resource_type: 'page', resource_id: '1', revision_id: '1', path: '/a' },
          { resource_type: 'article', resource_id: '2', revision_id: '2', path: '/a' },
        ],
      }),
    ).toThrow(/重复登记/)
    expect(() =>
      parseReleaseManifest({
        release_id: 'r',
        items: [{ resource_type: 'article', resource_id: '1', revision_id: '1', path: '/' }],
      }),
    ).toThrow(/根路径/)
  })

  it('资源类型映射到 page-data kind', () => {
    expect(expectedPageDataKind({ resourceType: 'page', path: '/' })).toBe('home')
    expect(expectedPageDataKind({ resourceType: 'page', path: '/about' })).toBe('page')
    expect(expectedPageDataKind({ resourceType: 'article', path: '/a' })).toBe('article')
  })
})

describe('构建产物与 manifest 交叉校验', () => {
  it('manifest 条目齐全时通过，频道页作为派生产物允许存在', () => {
    const summary = verifyBuiltManifest(parseReleaseManifest(validManifest), entries, {
      htmlRoutes,
    })

    expect(summary.itemCount).toBe(3)
    expect(summary.channelPaths).toEqual(['/articles'])
  })

  it('manifest 之外的残留 HTML 即使没有 page-data 也会失败', () => {
    expect(() =>
      verifyBuiltManifest(parseReleaseManifest(validManifest), entries, {
        htmlRoutes: [...htmlRoutes, '/stale'],
      }),
    ).toThrow(/manifest 之外的 HTML：\/stale/)

    // 带扩展名的非路由 HTML 同样视为残留。
    expect(() =>
      verifyBuiltManifest(parseReleaseManifest(validManifest), entries, {
        htmlRoutes: [...htmlRoutes, '/stale.html'],
      }),
    ).toThrow(/manifest 之外的 HTML：\/stale\.html/)
  })

  it('频道页 page-data 缺少 HTML 时失败', () => {
    expect(() =>
      verifyBuiltManifest(
        parseReleaseManifest(validManifest),
        entries.map((entry) =>
          entry.routePath === '/articles' ? { ...entry, hasHtml: false } : entry,
        ),
        { htmlRoutes: htmlRoutes.filter((route) => route !== '/articles') },
      ),
    ).toThrow(/频道页 \/articles 缺少 index\.html/)
  })

  it('缺少 page-data 或 HTML 时失败', () => {
    expect(() =>
      verifyBuiltManifest(
        parseReleaseManifest(validManifest),
        entries.filter((entry) => entry.routePath !== '/about'),
        { htmlRoutes },
      ),
    ).toThrow(/\/about 缺少 page-data\.json/)

    expect(() =>
      verifyBuiltManifest(
        parseReleaseManifest(validManifest),
        entries.map((entry) =>
          entry.routePath === '/articles/hello' ? { ...entry, hasHtml: false } : entry,
        ),
        { htmlRoutes },
      ),
    ).toThrow(/缺少 articles\/hello\/index\.html/)
  })

  it('page-data 路径与 manifest 不符时失败', () => {
    expect(() =>
      verifyBuiltManifest(
        parseReleaseManifest(validManifest),
        entries.map((entry) =>
          entry.routePath === '/about' ? { ...entry, pageDataPath: '/team' } : entry,
        ),
        { htmlRoutes },
      ),
    ).toThrow(/path 与 manifest 不一致/)
  })

  it('kind 与资源类型不符时失败', () => {
    expect(() =>
      verifyBuiltManifest(
        parseReleaseManifest(validManifest),
        entries.map((entry) =>
          entry.routePath === '/articles/hello' ? { ...entry, kind: 'page' } : entry,
        ),
        { htmlRoutes },
      ),
    ).toThrow(/kind 与 manifest 不一致/)
  })

  it('manifest 之外的普通页面残留时失败，重复产物也失败', () => {
    expect(() =>
      verifyBuiltManifest(
        parseReleaseManifest(validManifest),
        [...entries, { routePath: '/stale', pageDataPath: '/stale', kind: 'page', hasHtml: true }],
        { htmlRoutes: [...htmlRoutes, '/stale'] },
      ),
    ).toThrow(/manifest 之外的 page-data：\/stale/)

    expect(() =>
      verifyBuiltManifest(parseReleaseManifest(validManifest), [...entries, entries[1]], {
        htmlRoutes,
      }),
    ).toThrow(/重复出现 page-data/)
  })
})

describe('verify-release-manifest CLI', () => {
  it('产物完整时退出 0 并输出摘要', async () => {
    const distDir = await createDist()
    const manifestPath = path.join(distDir, 'manifest.json')
    await writeFile(manifestPath, JSON.stringify(validManifest), 'utf8')

    const result = runCli(['--manifest', manifestPath, '--dist', distDir])

    expect(result.status, result.stderr).toBe(0)
    expect(result.stdout).toContain('release=release-1')
    expect(result.stdout).toContain('内容条目=3')
    expect(result.stdout).toContain('频道页=1')
  })

  it('路径不符或缺少产物时退出非 0', async () => {
    const distDir = await createDist()
    const manifestPath = path.join(distDir, 'manifest.json')
    await writeFile(manifestPath, JSON.stringify(validManifest), 'utf8')
    await writeFile(
      path.join(distDir, 'about/page-data.json'),
      JSON.stringify({ kind: 'page', path: '/team' }),
      'utf8',
    )

    const mismatch = runCli(['--manifest', manifestPath, '--dist', distDir])
    expect(mismatch.status).toBe(1)
    expect(mismatch.stderr).toContain('path 与 manifest 不一致')

    await writeFile(
      path.join(distDir, 'about/page-data.json'),
      JSON.stringify({ kind: 'page', path: '/about' }),
      'utf8',
    )
    await rm(path.join(distDir, 'articles/hello/page-data.json'))
    const missing = runCli(['--manifest', manifestPath, '--dist', distDir])
    expect(missing.status).toBe(1)
    expect(missing.stderr).toContain('缺少 page-data.json')
  })

  it('manifest 之外的残留 HTML 让 CLI 失败，404.html 不参与校验', async () => {
    const distDir = await createDist()
    const manifestPath = path.join(distDir, 'manifest.json')
    await writeFile(manifestPath, JSON.stringify(validManifest), 'utf8')

    // 404.html 是构建产物的一部分，但不应被当作内容路由。
    expect(await collectBuiltHtmlRoutes(distDir)).toEqual([
      '/',
      '/about',
      '/articles',
      '/articles/hello',
    ])
    expect(htmlRouteFromFile(distDir, path.join(distDir, '404.html'))).toBeUndefined()

    await mkdir(path.join(distDir, 'stale'), { recursive: true })
    await writeFile(path.join(distDir, 'stale/index.html'), '<title>旧页面</title>', 'utf8')
    const stale = runCli(['--manifest', manifestPath, '--dist', distDir])
    expect(stale.status).toBe(1)
    expect(stale.stderr).toContain('manifest 之外的 HTML：/stale')

    await rm(path.join(distDir, 'stale'), { recursive: true, force: true })
    await rm(path.join(distDir, 'articles/index.html'))
    const channelMissingHtml = runCli(['--manifest', manifestPath, '--dist', distDir])
    expect(channelMissingHtml.status).toBe(1)
    expect(channelMissingHtml.stderr).toContain('频道页 /articles 缺少 index.html')
  })

  it('缺少参数时给出用法', () => {
    const result = runCli([])

    expect(result.status).toBe(1)
    expect(result.stderr).toContain('--manifest')
  })
})

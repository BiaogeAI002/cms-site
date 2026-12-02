import { readFile, readdir, stat } from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import {
  parseReleaseManifest,
  ReleaseManifestError,
  verifyBuiltManifest,
} from './release-manifest.mjs'

/**
 * 发布产物校验 CLI：
 *   node scripts/verify-release-manifest.mjs --manifest manifest.json --dist dist
 * M3 的 manifest.json 是该批次 release_items 的路径清单；部署上传前必须确认
 * 每个条目都有 HTML 与 page-data，且没有 manifest 之外的残留内容。
 */

async function listPageDataFiles(dir, result = []) {
  const entries = await readdir(dir, { withFileTypes: true })
  for (const entry of entries) {
    const entryPath = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      await listPageDataFiles(entryPath, result)
    } else if (entry.name === 'page-data.json') {
      result.push(entryPath)
    }
  }
  return result
}

/** 把 page-data.json 的磁盘位置换算成站点路由：dist/page-data.json → /。 */
export function routePathFromFile(distDir, filePath) {
  const relative = path.relative(distDir, path.dirname(filePath)).split(path.sep).join('/')
  return relative === '' ? '/' : `/${relative}`
}

export async function collectBuiltEntries(distDir) {
  const files = await listPageDataFiles(distDir)
  const entries = []
  for (const filePath of files.sort()) {
    const routePath = routePathFromFile(distDir, filePath)
    let pageData
    try {
      pageData = JSON.parse(await readFile(filePath, 'utf8'))
    } catch {
      throw new ReleaseManifestError(
        `page-data.json 无法解析：${path.relative(distDir, filePath)}`,
      )
    }
    if (typeof pageData !== 'object' || pageData === null || Array.isArray(pageData)) {
      throw new ReleaseManifestError(`page-data.json 必须是对象：${routePath}`)
    }
    const sitePath = pageData.path
    const kind = pageData.kind
    if (typeof sitePath !== 'string' || typeof kind !== 'string') {
      throw new ReleaseManifestError(`page-data.json 缺少 path/kind：${routePath}`)
    }
    const htmlPath = path.join(path.dirname(filePath), 'index.html')
    const hasHtml = await stat(htmlPath).then((info) => info.isFile()).catch(() => false)
    entries.push({ routePath, pageDataPath: sitePath, kind, hasHtml })
  }
  return entries
}

export async function verifyReleaseDirectory({ manifestPath, distDir }) {
  const raw = JSON.parse(await readFile(manifestPath, 'utf8'))
  const manifest = parseReleaseManifest(raw)
  const entries = await collectBuiltEntries(distDir)
  const summary = verifyBuiltManifest(manifest, entries)
  return { releaseId: manifest.releaseId, ...summary }
}

function readArg(name, fallback) {
  const prefix = `--${name}=`
  const inline = process.argv.slice(2).find((item) => item.startsWith(prefix))
  if (inline) return inline.slice(prefix.length)
  const index = process.argv.indexOf(`--${name}`)
  return index >= 0 ? process.argv[index + 1] : fallback
}

async function main() {
  const manifestPath = readArg('manifest')
  const distDir = readArg('dist')
  if (!manifestPath || !distDir) {
    throw new ReleaseManifestError(
      '用法：node scripts/verify-release-manifest.mjs --manifest <manifest.json> --dist <dist>',
    )
  }

  const summary = await verifyReleaseDirectory({
    manifestPath: path.resolve(manifestPath),
    distDir: path.resolve(distDir),
  })
  console.info(
    `[release-manifest] release=${summary.releaseId} 内容条目=${summary.itemCount} ` +
      `频道页=${summary.channelPaths.length} 校验通过`,
  )
}

const isDirectRun = process.argv[1]
  ? pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url
  : false

if (isDirectRun) {
  main().catch((error) => {
    console.error('[release-manifest] 校验失败：', error)
    process.exitCode = 1
  })
}

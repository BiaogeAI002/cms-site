import { createServer } from 'node:http'
import { readFile, stat } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

/**
 * 视觉回归用静态服务器：直接托管 `site/dist`。
 *
 * Vite preview 对 `/about` 这类无尾斜杠目录会回退到根 `index.html`，
 * 无法验证真实发布产物；这里按“精确文件 → 目录 index.html”解析，
 * 与 Nginx `try_files $uri $uri/index.html` 的部署行为一致。
 */
const MIME_TYPES = Object.freeze({
  '.html': 'text/html; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.woff2': 'font/woff2',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
})

export class StaticServerError extends Error {
  constructor(message) {
    super(message)
    this.name = 'StaticServerError'
  }
}

/** 把请求路径解析为 rootDir 内的真实文件；越界、反斜杠与空字节一律拒绝。 */
export async function resolveStaticFile(rootDir, requestUrl) {
  const rawPath = String(requestUrl).split(/[?#]/, 1)[0] ?? '/'
  let decoded
  try {
    decoded = decodeURIComponent(rawPath)
  } catch {
    return undefined
  }
  if (decoded.includes('\0') || decoded.includes('\\')) return undefined

  const normalized = path.posix.normalize(decoded.startsWith('/') ? decoded : `/${decoded}`)
  if (!normalized.startsWith('/') || normalized.includes('..')) return undefined

  const root = path.resolve(rootDir)
  const candidates = []
  if (normalized.endsWith('/')) {
    candidates.push(path.join(root, normalized, 'index.html'))
  } else {
    candidates.push(path.join(root, normalized))
    // 无扩展名的目录路由（/about）回退到 /about/index.html；带扩展名的资源不猜测。
    if (path.posix.extname(normalized) === '') {
      candidates.push(path.join(root, normalized, 'index.html'))
    }
  }

  for (const candidate of candidates) {
    const resolved = path.resolve(candidate)
    if (resolved !== root && !resolved.startsWith(`${root}${path.sep}`)) continue
    const info = await stat(resolved).catch(() => undefined)
    if (info?.isFile()) return resolved
  }
  return undefined
}

function contentType(filePath) {
  return MIME_TYPES[path.extname(filePath).toLowerCase()] ?? 'application/octet-stream'
}

export function createStaticServer({ rootDir }) {
  return createServer((request, response) => {
    void (async () => {
      const filePath = await resolveStaticFile(rootDir, request.url ?? '/')
      if (!filePath) {
        const notFound = await resolveStaticFile(rootDir, '/404.html')
        response.statusCode = 404
        response.setHeader('Content-Type', 'text/html; charset=utf-8')
        response.setHeader('Cache-Control', 'no-store')
        response.end(
          notFound ? await readFile(notFound) : 'Not Found',
        )
        return
      }

      response.statusCode = 200
      response.setHeader('Content-Type', contentType(filePath))
      // 视觉回归每次都读取刚构建的产物，禁用缓存避免旧字节影响截图。
      response.setHeader('Cache-Control', 'no-store')
      response.end(await readFile(filePath))
    })().catch((error) => {
      response.statusCode = 500
      response.end(`静态服务器错误：${String(error)}`)
    })
  })
}

function readArg(name, fallback) {
  const prefix = `--${name}=`
  const inline = process.argv.slice(2).find((item) => item.startsWith(prefix))
  if (inline) return inline.slice(prefix.length)
  const index = process.argv.indexOf(`--${name}`)
  return index >= 0 ? process.argv[index + 1] : fallback
}

async function main() {
  const siteDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
  const rootDir = path.resolve(readArg('root', path.join(siteDir, 'dist')))
  const port = Number(readArg('port', process.env.PORT ?? '4174'))
  const host = readArg('host', '127.0.0.1')

  const info = await stat(path.join(rootDir, 'index.html')).catch(() => undefined)
  if (!info?.isFile()) {
    throw new StaticServerError(`dist 目录缺少 index.html，请先执行站点构建：${rootDir}`)
  }

  const server = createStaticServer({ rootDir })
  server.listen(port, host, () => {
    console.info(`[site] 静态产物服务：http://${host}:${port}/（root=${rootDir}）`)
  })
}

const isDirectRun = process.argv[1]
  ? pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url
  : false

if (isDirectRun) {
  main().catch((error) => {
    console.error('[site] 静态服务器启动失败：', error)
    process.exitCode = 1
  })
}

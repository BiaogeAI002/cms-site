import { execFileSync } from 'node:child_process'
import { createReadStream, existsSync, mkdirSync, statSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { createServer, type ServerResponse } from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type { APIRequestContext, APIResponse, Playwright } from '@playwright/test'

export type JsonObject = Record<string, unknown>
export type ApiMethod = 'get' | 'post' | 'put' | 'patch' | 'delete'

export interface ApiSession {
  readonly context: APIRequestContext
  readonly headers: Record<string, string>
  readonly email: string
}

interface MutateOptions {
  readonly headers?: Record<string, string>
  readonly multipart?: Record<string, unknown>
}

interface ServedSite {
  readonly url: string
  close(): Promise<void>
}

const WEB_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const REPO_ROOT = path.resolve(WEB_ROOT, '..')
const SITE_DIST = path.join(WEB_ROOT, 'site/dist')
const API_BASE_URL = process.env.CMS_E2E_API_URL ?? 'http://127.0.0.1:8011'
const E2E_PASSWORD = process.env.CMS_E2E_PASSWORD ?? 'StrongPass123!'

export function apiBaseUrl(): string {
  return API_BASE_URL
}

export function mediaRoot(): string {
  return process.env.CMS_MEDIA_ROOT ?? path.join(REPO_ROOT, '.media-e2e')
}

function releaseRoot(): string {
  return process.env.CMS_RELEASE_ROOT ?? path.join(REPO_ROOT, '.releases-e2e')
}

function pythonCommand(): string {
  return process.env.CMS_E2E_PYTHON ?? 'python'
}

function backendEnv(): NodeJS.ProcessEnv {
  return {
    ...process.env,
    PYTHONPATH: [path.join(REPO_ROOT, 'backend'), process.env.PYTHONPATH]
      .filter(Boolean)
      .join(path.delimiter),
  }
}

export async function loginAs(playwright: Playwright, role: string): Promise<ApiSession> {
  const context = await playwright.request.newContext({
    baseURL: API_BASE_URL,
    extraHTTPHeaders: { accept: 'application/json' },
  })
  const email = `${role}@e2e.test`
  const response = await withNetworkRetry(() =>
    context.post('/api/v1/auth/login', {
      data: { email, password: E2E_PASSWORD },
    }),
  )
  if (!response.ok()) {
    throw new Error(`E2E 登录失败 ${role}: ${response.status()} ${await response.text()}`)
  }
  const payload = (await response.json()) as { csrf_token: string }
  return {
    context,
    email,
    headers: {
      accept: 'application/json',
      'X-CSRF-Token': payload.csrf_token,
    },
  }
}

export async function mutate<T>(
  session: ApiSession,
  method: ApiMethod,
  url: string,
  data?: unknown,
  options: MutateOptions = {},
): Promise<T> {
  const headers: Record<string, string> = { ...session.headers, ...options.headers }
  if (data !== undefined && options.multipart === undefined) {
    headers['Content-Type'] = 'application/json'
  }
  const response = await withNetworkRetry(() =>
    session.context.fetch(url, {
      method: method.toUpperCase(),
      headers,
      data,
      multipart: options.multipart,
    }),
  )
  if (!response.ok()) {
    throw new Error(
      `E2E API 失败 ${method.toUpperCase()} ${url}: ${response.status()} ${await response.text()}`,
    )
  }
  if (response.status() === 204) return undefined as T
  return (await response.json()) as T
}

export async function getWithRetry(context: APIRequestContext, url: string): Promise<APIResponse> {
  return withNetworkRetry(() => context.get(url))
}

async function withNetworkRetry<T>(operation: () => Promise<T>): Promise<T> {
  try {
    return await operation()
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    if (!/ECONNRESET|socket hang up/i.test(message)) throw error
    return operation()
  }
}

export async function runWorker(): Promise<void> {
  execFileSync(pythonCommand(), ['-m', 'app.cms.publishing.worker'], {
    cwd: REPO_ROOT,
    env: backendEnv(),
    stdio: 'pipe',
  })
}

export async function buildReleaseSite(): Promise<void> {
  await rm(SITE_DIST, { recursive: true, force: true })
  const snapshot = path.join(releaseRoot(), 'current/content.json')
  if (!existsSync(snapshot)) throw new Error(`缺少发布快照：${snapshot}`)
  execFileSync('pnpm', ['--filter', '@cms/site', 'build:release'], {
    cwd: WEB_ROOT,
    env: {
      ...backendEnv(),
      CMS_SITE_SNAPSHOT: snapshot,
    },
    stdio: 'pipe',
  })
}

function sendFile(
  response: ServerResponse,
  filePath: string,
  statusCode = 200,
  headers: Record<string, string> = {},
): void {
  response.writeHead(statusCode, {
    'Content-Type': contentType(filePath),
    'X-Content-Type-Options': 'nosniff',
    ...headers,
  })
  createReadStream(filePath).pipe(response)
}

function contentType(filePath: string): string {
  const extension = path.extname(filePath).toLowerCase()
  return (
    {
      '.css': 'text/css; charset=utf-8',
      '.html': 'text/html; charset=utf-8',
      '.js': 'text/javascript; charset=utf-8',
      '.json': 'application/json; charset=utf-8',
      '.pdf': 'application/pdf',
      '.png': 'image/png',
      '.svg': 'image/svg+xml',
      '.txt': 'text/plain; charset=utf-8',
      '.woff2': 'font/woff2',
      '.xml': 'application/xml; charset=utf-8',
    } as Record<string, string>
  )[extension] ?? 'application/octet-stream'
}

function safePath(root: string, pathname: string): string | undefined {
  let decoded: string
  try {
    decoded = decodeURIComponent(pathname)
  } catch {
    return undefined
  }
  if (decoded.includes('\0') || decoded.split('/').includes('..')) return undefined
  const target = path.resolve(root, `.${decoded}`)
  return target === root || target.startsWith(`${root}${path.sep}`) ? target : undefined
}

async function listen(
  handler: Parameters<typeof createServer>[0],
  port: number,
): Promise<ServedSite> {
  const server = createServer(handler)
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, '127.0.0.1', () => resolve())
  })
  const address = server.address()
  if (address === null || typeof address === 'string') {
    throw new Error('测试服务器未返回端口')
  }
  return {
    url: `http://127.0.0.1:${address.port}`,
    close: () =>
      new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      ),
  }
}

export async function startStaticSite(): Promise<ServedSite> {
  if (!existsSync(path.join(SITE_DIST, 'index.html'))) {
    throw new Error('公开站点 dist 尚未构建')
  }
  return listen((request, response) => {
    const requestUrl = new URL(request.url ?? '/', 'http://127.0.0.1')
    const target = safePath(SITE_DIST, requestUrl.pathname)
    if (!target) {
      response.writeHead(400).end('bad path')
      return
    }
    let filePath = target
    if (existsSync(filePath) && statSync(filePath).isDirectory()) {
      filePath = path.join(filePath, 'index.html')
    }
    const commonHeaders = {
      'Content-Security-Policy':
        "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; " +
        "img-src 'self' https: data:; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'",
      'Permissions-Policy': 'camera=(), geolocation=(), microphone=()',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
    }
    if (existsSync(filePath) && statSync(filePath).isFile()) {
      sendFile(response, filePath, 200, commonHeaders)
      return
    }
    sendFile(response, path.join(SITE_DIST, '404.html'), 404, commonHeaders)
  }, 0)
}

export async function startMediaServer(root: string): Promise<ServedSite> {
  mkdirSync(root, { recursive: true })
  const port = Number(process.env.CMS_E2E_MEDIA_PORT ?? 4181)
  return listen((request, response) => {
    const requestUrl = new URL(request.url ?? '/', 'http://127.0.0.1')
    if (!requestUrl.pathname.startsWith('/media/')) {
      response.writeHead(404).end('not found')
      return
    }
    const target = safePath(root, requestUrl.pathname.slice('/media'.length))
    if (!target || !existsSync(target) || !statSync(target).isFile()) {
      response.writeHead(404, { 'X-Content-Type-Options': 'nosniff' }).end('not found')
      return
    }
    const fileName = path.basename(target)
    sendFile(response, target, 200, {
      'Content-Disposition':
        path.extname(target) === '.pdf' ? `attachment; filename="${fileName}"` : 'inline',
      'Cache-Control': 'public, max-age=31536000, immutable',
    })
  }, port)
}

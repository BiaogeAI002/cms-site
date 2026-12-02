import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import vue from '@vitejs/plugin-vue'
import { defineConfig, type Plugin } from 'vite'

const siteDir = path.dirname(fileURLToPath(import.meta.url))
const defaultSnapshotPath = path.join(siteDir, 'fixtures/demo-release.json')

/**
 * 构建期发布快照注入：生产构建必须通过 CMS_SITE_SNAPSHOT 指向 M3 发布批次
 * 导出的内容快照（只含已发布页面/文章）；未配置时使用演示快照。
 */
function readSnapshotSource(): string {
  const configured = process.env.CMS_SITE_SNAPSHOT?.trim()
  const filePath = configured ? path.resolve(process.cwd(), configured) : defaultSnapshotPath
  try {
    return readFileSync(filePath, 'utf8')
  } catch (error) {
    throw new Error(`无法读取发布快照 ${filePath}`, { cause: error })
  }
}

/**
 * 开发服务器按路由输出 page-data.json，与 SSG 产物保持同一份数据来源；
 * 客户端始终只读静态 JSON，不把整站内容打进 JS bundle。
 */
function cmsSitePageData(): Plugin {
  return {
    name: 'cms-site-page-data',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const url = request.url ?? ''
        const pathname = url.split('?')[0] ?? ''
        if (!pathname.endsWith('/page-data.json')) {
          next()
          return
        }

        void (async () => {
          try {
            const routePath = decodeURIComponent(pathname.slice(0, -'page-data.json'.length)) || '/'
            const module = await server.ssrLoadModule('/src/entry-server.ts')
            const build = await module.createSiteBuildForProject()
            const rendered = await build.renderRoute(routePath)
            response.setHeader('Content-Type', 'application/json; charset=utf-8')
            response.setHeader('Cache-Control', 'no-store')
            response.end(`${JSON.stringify(rendered.pageData)}\n`)
          } catch (error) {
            server.config.logger.error(`[cms-site] page-data 生成失败：${String(error)}`)
            response.statusCode = 500
            response.end('page data unavailable')
          }
        })()
      })
    },
  }
}

export default defineConfig({
  plugins: [vue(), cmsSitePageData()],
  define: {
    __CMS_SITE_SNAPSHOT_JSON__: JSON.stringify(readSnapshotSource()),
    __CMS_SITE_BASE_URL__: JSON.stringify(process.env.CMS_SITE_BASE_URL?.trim() ?? ''),
    __CMS_PUBLIC_API_BASE_URL__: JSON.stringify(process.env.CMS_PUBLIC_API_BASE_URL?.trim() ?? ''),
  },
  server: { port: 5174 },
  preview: { port: 4174 },
})

import path from 'node:path'
import { fileURLToPath } from 'node:url'
import vue from '@vitejs/plugin-vue'
import { defineConfig, type Plugin } from 'vite'
import { resolvePublicApiMode } from './src/config/public-api-mode'
import { resolveSnapshotSource } from './src/data/snapshot-source'

const siteDir = path.dirname(fileURLToPath(import.meta.url))
const defaultSnapshotPath = path.join(siteDir, 'fixtures/demo-release.json')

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

export default defineConfig(({ command }) => {
  // 生产构建 + CMS_PUBLIC_API_BASE_URL 且无显式 opt-in/token 时在配置阶段失败，
  // 避免实验性 API 模式绕过 120 次/分钟限流直接进入发布产物。
  const apiMode = resolvePublicApiMode({
    command,
    apiBaseUrl: process.env.CMS_PUBLIC_API_BASE_URL,
    allowExperimentalProduction: process.env.CMS_PUBLIC_API_ALLOW_PRODUCTION === 'true',
    buildToken: process.env.CMS_PUBLIC_API_BUILD_TOKEN,
  })

  // 生产构建缺 CMS_SITE_SNAPSHOT 时直接失败；演示构建需显式放行。
  const snapshotSource = resolveSnapshotSource({
    command,
    configuredPath: process.env.CMS_SITE_SNAPSHOT,
    allowDemoSnapshot: process.env.CMS_SITE_ALLOW_DEMO_SNAPSHOT === 'true',
    demoSnapshotPath: defaultSnapshotPath,
  })

  return {
    plugins: [vue(), cmsSitePageData()],
    define: {
      __CMS_SITE_SNAPSHOT_JSON__: JSON.stringify(snapshotSource),
      __CMS_SITE_BASE_URL__: JSON.stringify(process.env.CMS_SITE_BASE_URL?.trim() ?? ''),
      __CMS_PUBLIC_API_BASE_URL__: JSON.stringify(apiMode.apiBaseUrl ?? ''),
    },
    server: { port: 5174 },
    preview: { port: 4174 },
  }
})

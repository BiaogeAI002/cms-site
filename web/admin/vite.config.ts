import { writeFile } from 'node:fs/promises'
import path from 'node:path'
import vue from '@vitejs/plugin-vue'
import { defineConfig, type Plugin } from 'vite'
import { injectAdminSecurityMeta, renderAdminHeadersFile } from './src/security-headers'

/**
 * 生产构建注入 CSP meta，并按同一组常量生成静态托管 `_headers`。
 * 响应头与 meta 都由 security-headers.ts 生成，避免两处策略漂移；
 * 开发服务器不注入，避免 Vite HMR 的 inline/websocket 被拦截。
 */
export function adminSecurityHeaders(): Plugin {
  let outDir = ''
  return {
    name: 'cms-admin-security-headers',
    apply: 'build',
    configResolved(config) {
      outDir = path.resolve(config.root, config.build.outDir)
    },
    transformIndexHtml(html) {
      return injectAdminSecurityMeta(html)
    },
    async writeBundle() {
      // 托管层只认构建产物根目录的 _headers；写入时机在 Vite 复制 public 之后。
      await writeFile(path.join(outDir, '_headers'), renderAdminHeadersFile(), 'utf8')
    },
  }
}

export default defineConfig({
  plugins: [vue(), adminSecurityHeaders()],
  server: { port: 5173 },
  preview: { port: 4173 },
})

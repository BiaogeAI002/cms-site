import vue from '@vitejs/plugin-vue'
import { defineConfig, type Plugin } from 'vite'
import { injectAdminSecurityMeta } from './src/security-headers'

/** 生产构建注入 CSP meta；开发服务器不注入，避免 Vite HMR 的 inline/websocket 被拦截。 */
export function adminSecurityHeaders(): Plugin {
  return {
    name: 'cms-admin-security-headers',
    apply: 'build',
    transformIndexHtml(html) {
      return injectAdminSecurityMeta(html)
    },
  }
}

export default defineConfig({
  plugins: [vue(), adminSecurityHeaders()],
  server: { port: 5173 },
  preview: { port: 4173 },
})

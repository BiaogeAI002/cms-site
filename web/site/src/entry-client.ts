import { createApp, createSSRApp } from 'vue'
import '@cms/ui/tokens.css'
import App from './App.vue'
import { loadPageDataForPath } from './client/load-page-data'
import './styles.css'

export interface EntryBootstrapDependencies {
  createApp: typeof createApp
  createSSRApp: typeof createSSRApp
  loadPageData: typeof loadPageDataForPath
}

/**
 * 客户端只负责对预渲染 HTML 做 hydration。
 * 页面数据来自同目录 page-data.json（静态数据文件，不含可执行脚本）；
 * 非法路径、缺失文件或数据与路由不一致时渲染 404，避免错配首页或其他页面数据。
 */
export async function bootstrap(
  container: HTMLDivElement | null = typeof document === 'undefined'
    ? null
    : document.querySelector<HTMLDivElement>('#app'),
  dependencies: EntryBootstrapDependencies = {
    createApp,
    createSSRApp,
    loadPageData: loadPageDataForPath,
  },
): Promise<void> {
  if (!container) {
    throw new Error('缺少 #app 挂载节点，无法启动公开站点')
  }

  const page = await dependencies.loadPageData(window.location.pathname, (url) =>
    fetch(url, { headers: { accept: 'application/json' } }),
  )
  // 构建产物已由 prerender 注入服务端 HTML 时走 hydration；开发服务器只有占位注释。
  const app =
    container.childElementCount > 0
      ? dependencies.createSSRApp(App, { page })
      : dependencies.createApp(App, { page })
  app.mount(container)
}

if (typeof document !== 'undefined' && import.meta.env.MODE !== 'test') {
  void bootstrap()
}

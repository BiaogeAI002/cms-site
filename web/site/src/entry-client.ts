import { createApp, createSSRApp } from 'vue'
import '@cms/ui/tokens.css'
import App from './App.vue'
import { createNotFoundPageData, parsePageData } from './data/page-data'
import type { PageRenderData } from './pages/page-model'
import { pageDataUrl } from './site-routing'
import './styles.css'

/**
 * 客户端只负责对预渲染 HTML 做 hydration。
 * 页面数据来自同目录 page-data.json（静态数据文件，不含可执行脚本）；
 * 缺失或损坏时渲染 404，避免用半截数据覆盖已产出的正文。
 */
async function loadPageData(): Promise<PageRenderData> {
  try {
    const response = await fetch(pageDataUrl(window.location.pathname), {
      headers: { accept: 'application/json' },
    })
    if (!response.ok) return createNotFoundPageData(window.location.pathname)
    return parsePageData(await response.json()) ?? createNotFoundPageData(window.location.pathname)
  } catch {
    return createNotFoundPageData(window.location.pathname)
  }
}

async function bootstrap(): Promise<void> {
  const container = document.querySelector<HTMLDivElement>('#app')
  if (!container) {
    throw new Error('缺少 #app 挂载节点，无法启动公开站点')
  }

  const page = await loadPageData()
  // 构建产物已由 prerender 注入服务端 HTML 时走 hydration；开发服务器只有占位注释。
  const app = container.childElementCount > 0 ? createSSRApp(App, { page }) : createApp(App, { page })
  app.mount(container)
}

void bootstrap()

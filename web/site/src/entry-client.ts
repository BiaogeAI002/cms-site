import { createApp, createSSRApp } from 'vue'
import '@cms/ui/tokens.css'
import App from './App.vue'
import { loadDemoPage } from './demo-page'
import './styles.css'

async function bootstrap(): Promise<void> {
  const container = document.querySelector<HTMLDivElement>('#app')
  if (!container) {
    throw new Error('缺少 #app 挂载节点，无法启动公开站点')
  }

  const { blocks, data } = await loadDemoPage()

  // 构建产物已由 prerender 注入服务端 HTML 时走 hydration；
  // 开发服务器只有占位注释，按普通客户端渲染启动。
  const app = container.childElementCount > 0 ? createSSRApp(App, { blocks, data }) : createApp(App, { blocks, data })
  app.mount(container)
}

void bootstrap()

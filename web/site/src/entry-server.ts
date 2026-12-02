import { createSSRApp } from 'vue'
import { renderToString } from 'vue/server-renderer'
import App from './App.vue'
import { loadDemoPage } from './demo-page'

/** 构建期预渲染入口：由 scripts/prerender.mjs 在 client build 之后调用。 */
export async function render(): Promise<string> {
  const { blocks, data } = await loadDemoPage()
  return renderToString(createSSRApp(App, { blocks, data }))
}

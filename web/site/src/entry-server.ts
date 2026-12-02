import { createSSRApp } from 'vue'
import { renderToString } from 'vue/server-renderer'
import App from './App.vue'

/** 构建期预渲染入口：由 scripts/prerender.mjs 在 client build 之后调用。 */
export async function render(): Promise<string> {
  return renderToString(createSSRApp(App))
}

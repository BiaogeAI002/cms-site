import { readFile, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

// 构建期预渲染：把 SSR bundle 的输出写回 client build 生成的 dist/index.html。
// 这样静态托管无需 Node 运行时即可返回包含正文 HTML 的页面，后续 M3 由发布 Worker 复用同一思路。
const siteDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const templatePath = path.join(siteDir, 'dist/index.html')
const serverEntryPath = path.join(siteDir, 'dist/server/entry-server.js')
const marker = '<!--app-html-->'

const template = await readFile(templatePath, 'utf8')
if (!template.includes(marker)) {
  throw new Error(`预渲染失败：${templatePath} 缺少占位标记 ${marker}`)
}

const { render } = await import(pathToFileURL(serverEntryPath).href)
const appHtml = await render()

await writeFile(templatePath, template.replace(marker, appHtml), 'utf8')
await rm(path.join(siteDir, 'dist/server'), { recursive: true, force: true })

console.info('[site] SSG 预渲染完成：dist/index.html')

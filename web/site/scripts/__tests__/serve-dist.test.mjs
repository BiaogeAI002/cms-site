// @vitest-environment node
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createStaticServer, resolveStaticFile } from '../serve-dist.mjs'

const tempDirs = []

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

async function createDist() {
  const dir = await mkdtemp(path.join(tmpdir(), 'cms-serve-dist-'))
  tempDirs.push(dir)
  await writeFile(path.join(dir, 'index.html'), '<title>首页</title>', 'utf8')
  await writeFile(path.join(dir, '404.html'), '<title>404</title>', 'utf8')
  await mkdir(path.join(dir, 'about'), { recursive: true })
  await writeFile(path.join(dir, 'about/index.html'), '<title>关于</title>', 'utf8')
  await writeFile(path.join(dir, 'about/page-data.json'), '{"path":"/about"}', 'utf8')
  await mkdir(path.join(dir, 'assets'), { recursive: true })
  await writeFile(path.join(dir, 'assets/app.js'), 'console.info(1)', 'utf8')
  return dir
}

describe('静态产物服务器', () => {
  it('无尾斜杠目录路由回退到目录 index.html', async () => {
    const dir = await createDist()

    expect(await resolveStaticFile(dir, '/')).toBe(path.join(dir, 'index.html'))
    expect(await resolveStaticFile(dir, '/about')).toBe(path.join(dir, 'about/index.html'))
    expect(await resolveStaticFile(dir, '/about/')).toBe(path.join(dir, 'about/index.html'))
    expect(await resolveStaticFile(dir, '/about/page-data.json?x=1')).toBe(
      path.join(dir, 'about/page-data.json'),
    )
    expect(await resolveStaticFile(dir, '/assets/app.js')).toBe(path.join(dir, 'assets/app.js'))
  })

  it('拒绝越界、反斜杠与非法编码路径', async () => {
    const dir = await createDist()

    expect(await resolveStaticFile(dir, '/../package.json')).toBeUndefined()
    expect(await resolveStaticFile(dir, '/%2e%2e/%2e%2e/etc/passwd')).toBeUndefined()
    expect(await resolveStaticFile(dir, '/assets%5Capp.js')).toBeUndefined()
    expect(await resolveStaticFile(dir, '/bad%ZZ')).toBeUndefined()
    expect(await resolveStaticFile(dir, '/missing')).toBeUndefined()
  })

  it('按内容类型返回文件，未知路径返回 404.html', async () => {
    const dir = await createDist()
    const server = createStaticServer({ rootDir: dir })
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
    const { port } = server.address()
    const base = `http://127.0.0.1:${port}`

    try {
      const home = await fetch(`${base}/`)
      expect(home.status).toBe(200)
      expect(home.headers.get('content-type')).toContain('text/html')
      expect(await home.text()).toContain('首页')

      const data = await fetch(`${base}/about/page-data.json`)
      expect(data.status).toBe(200)
      expect(data.headers.get('content-type')).toContain('application/json')

      const missing = await fetch(`${base}/missing`)
      expect(missing.status).toBe(404)
      expect(await missing.text()).toContain('404')
    } finally {
      await new Promise((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      )
    }
  })
})

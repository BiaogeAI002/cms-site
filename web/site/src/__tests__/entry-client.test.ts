import { afterEach, describe, expect, it, vi } from 'vitest'
import { createNotFoundPageData } from '../data/page-data'
import { bootstrap, type EntryBootstrapDependencies } from '../entry-client'
import { loadPageDataForPath } from '../client/load-page-data'

const vueMocks = vi.hoisted(() => ({
  createApp: vi.fn(),
  createSSRApp: vi.fn(),
}))

vi.mock('vue', async (importOriginal) => {
  const original = await importOriginal<Record<string, unknown>>()
  return { ...original, ...vueMocks }
})

vi.mock('../client/load-page-data', () => ({
  loadPageDataForPath: vi.fn(),
}))

describe('公开站点客户端入口', () => {
  afterEach(() => {
    document.body.innerHTML = ''
    vi.restoreAllMocks()
  })

  it('缺少挂载节点时拒绝启动', async () => {
    await expect(bootstrap(null)).rejects.toThrow('缺少 #app 挂载节点')
  })

  it('已有预渲染子节点时执行 hydration', async () => {
    const mount = vi.fn()
    const createSSRApp = vi.fn(() => ({ mount }))
    const dependencies = {
      createApp: vi.fn(),
      createSSRApp,
      loadPageData: vi.fn().mockResolvedValue(createNotFoundPageData('/')),
    } as unknown as EntryBootstrapDependencies
    const container = document.createElement('div')
    container.innerHTML = '<main>prerendered</main>'

    await bootstrap(container, dependencies)

    expect(createSSRApp).toHaveBeenCalledOnce()
    expect(mount).toHaveBeenCalledWith(container)
  })

  it('没有预渲染子节点时执行客户端挂载', async () => {
    const mount = vi.fn()
    const createApp = vi.fn(() => ({ mount }))
    const dependencies = {
      createApp,
      createSSRApp: vi.fn(),
      loadPageData: vi.fn().mockResolvedValue(createNotFoundPageData('/')),
    } as unknown as EntryBootstrapDependencies
    const container = document.createElement('div')

    await bootstrap(container, dependencies)

    expect(createApp).toHaveBeenCalledOnce()
    expect(mount).toHaveBeenCalledWith(container)
  })

  it('默认 bootstrap 查询 #app、读取当前路径并通过默认依赖挂载', async () => {
    const mount = vi.fn()
    vueMocks.createApp.mockReturnValue({ mount })
    vi.mocked(loadPageDataForPath).mockImplementation(async (_path, fetchPageData) => {
      await fetchPageData('/page-data.json')
      return createNotFoundPageData('/')
    })
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}'))
    const container = document.createElement('div')
    container.id = 'app'
    document.body.append(container)

    await bootstrap()

    expect(loadPageDataForPath).toHaveBeenCalledWith('/', expect.any(Function))
    expect(fetchMock).toHaveBeenCalledWith('/page-data.json', {
      headers: { accept: 'application/json' },
    })
    expect(vueMocks.createApp).toHaveBeenCalledOnce()
    expect(mount).toHaveBeenCalledWith(container)
  })
})

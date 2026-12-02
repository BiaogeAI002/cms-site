import { describe, expect, it, vi } from 'vitest'
import { createNotFoundPageData } from '../data/page-data'
import { bootstrap, type EntryBootstrapDependencies } from '../entry-client'

describe('公开站点客户端入口', () => {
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
})

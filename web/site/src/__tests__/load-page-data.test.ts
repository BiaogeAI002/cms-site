import { describe, expect, it, vi } from 'vitest'
import { loadPageDataForPath, type PageDataFetch } from '../client/load-page-data'

const homePage = {
  kind: 'home',
  path: '/',
  title: '澄明科技',
  blocks: [],
  data: {},
}

const aboutPage = {
  kind: 'page',
  path: '/about',
  title: '关于',
  blocks: [],
  data: {},
}

function createFetch(responses: Readonly<Record<string, { ok?: boolean; body?: unknown }>>): {
  fetchImpl: PageDataFetch
  calls: string[]
} {
  const calls: string[] = []
  return {
    calls,
    fetchImpl: async (url: string) => {
      calls.push(url)
      const response = responses[url]
      if (!response) return { ok: false, json: async () => null }
      return { ok: response.ok ?? true, json: async () => response.body }
    },
  }
}

describe('客户端页面数据加载', () => {
  it('按当前路由读取 page-data 并校验路径一致', async () => {
    const { fetchImpl, calls } = createFetch({ '/about/page-data.json': { body: aboutPage } })

    const page = await loadPageDataForPath('/about', fetchImpl)

    expect(page).toEqual(aboutPage)
    expect(calls).toEqual(['/about/page-data.json'])
  })

  it('非法路径不请求 page-data，直接渲染 404', async () => {
    for (const pathname of ['/Bad', '/bad path', '/articles/%2e%2e', 'https://evil.example.com']) {
      const { fetchImpl, calls } = createFetch({})

      const page = await loadPageDataForPath(pathname, fetchImpl)

      expect(page.kind).toBe('not-found')
      expect(calls).toEqual([])
    }
  })

  it('页面数据路径与路由不一致时渲染 404，避免错配首页', async () => {
    const { fetchImpl } = createFetch({ '/bad/page-data.json': { body: homePage } })

    const page = await loadPageDataForPath('/bad', fetchImpl)

    expect(page.kind).toBe('not-found')
    expect(page.path).toBe('/bad')
  })

  it.each([
    ['404 响应', { '/about/page-data.json': { ok: false } }],
    ['损坏 JSON', { '/about/page-data.json': { body: { kind: 'unknown' } } }],
  ])('请求异常时降级 404：%s', async (_name, responses) => {
    const { fetchImpl } = createFetch(responses)

    expect((await loadPageDataForPath('/about', fetchImpl)).kind).toBe('not-found')
  })

  it('网络异常时降级 404', async () => {
    const fetchImpl = vi.fn(async () => {
      throw new Error('offline')
    })

    expect((await loadPageDataForPath('/about', fetchImpl)).kind).toBe('not-found')
  })
})

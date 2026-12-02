import { afterEach, describe, expect, it, vi } from 'vitest'
import fixture from '../../fixtures/demo-release.json'
import { createSiteRepository } from '../data/provider'
import { parseSnapshotBundle } from '../data/snapshot'
import type { SiteSnapshotBundle } from '../data/types'

afterEach(() => {
  delete (globalThis as Record<string, unknown>).__CMS_PUBLIC_API_BASE_URL__
})

describe('数据来源选择', () => {
  it('未配置公开 API 时使用发布快照', async () => {
    const snapshot = parseSnapshotBundle(fixture)
    const repository = await createSiteRepository({ snapshot })

    expect(repository.site.name).toBe('澄明科技')
    expect(await repository.findPageByPath('/')).toBeDefined()
  })

  it('显式公开 API 地址时切换为 HTTP 仓储', async () => {
    const fetchImpl = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        id: 'site-api',
        name: 'API 站点',
        domain: 'cms.example.com',
        locale: 'zh-CN',
        navigation: { revision: 1, items: [] },
        seo_defaults: {},
        organization: { name: 'API 站点', url: 'https://cms.example.com' },
        updated_at: '2026-01-20T08:00:00Z',
      }),
    }))

    const repository = await createSiteRepository({
      snapshot: parseSnapshotBundle(fixture),
      apiBaseUrl: 'https://api.cms.example.com',
      fetchImpl,
    })

    expect(repository.site.id).toBe('site-api')
    expect(fetchImpl).toHaveBeenCalledWith('https://api.cms.example.com/public/v1/site')
  })

  it('构建期注入的 API 地址优先于快照', async () => {
    ;(globalThis as Record<string, unknown>).__CMS_PUBLIC_API_BASE_URL__ = ' https://injected.example.com '
    const fetchImpl = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        id: 'injected',
        name: '注入站点',
        domain: 'cms.example.com',
        locale: 'zh-CN',
        navigation: { revision: 1, items: [] },
        seo_defaults: {},
        organization: { name: '注入站点', url: 'https://cms.example.com' },
        updated_at: '2026-01-20T08:00:00Z',
      }),
    }))

    const repository = await createSiteRepository({ snapshot: parseSnapshotBundle(fixture), fetchImpl })

    expect(repository.site.id).toBe('injected')
    expect(fetchImpl).toHaveBeenCalledWith('https://injected.example.com/public/v1/site')
  })

  it('注入值为空白时继续使用快照', async () => {
    ;(globalThis as Record<string, unknown>).__CMS_PUBLIC_API_BASE_URL__ = '   '
    const repository = await createSiteRepository({ snapshot: parseSnapshotBundle(fixture) })

    expect(repository.site.id).toBe(fixture.site.id)
  })

  it('快照类型保持只读边界', async () => {
    const snapshot: SiteSnapshotBundle = parseSnapshotBundle(fixture)
    const repository = await createSiteRepository({ snapshot })

    expect(Object.isFrozen(snapshot.pages)).toBe(true)
    expect(Object.isFrozen(repository.site)).toBe(true)
  })
})

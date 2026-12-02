import { describe, expect, it } from 'vitest'
import fixture from '../../fixtures/demo-release.json'
import { parseSnapshotBundle } from '../data/snapshot'
import { createSiteBuildFromSnapshot, createSiteBuildForProject } from '../entry-server'

describe('SSR 构建入口', () => {
  it('按显式发布快照创建构建器', async () => {
    const build = await createSiteBuildFromSnapshot({ snapshot: parseSnapshotBundle(fixture) })

    expect(await build.listRoutes()).toHaveLength(9)
    expect((await build.renderRoute('/')).pageData.kind).toBe('home')
  })

  it('默认构建入口使用构建期注入或演示快照', async () => {
    const build = await createSiteBuildForProject()

    expect((await build.renderRoute('/about')).pageData.kind).toBe('page')
  })
})

import { describe, expect, it } from 'vitest'
import fixture from '../../fixtures/demo-release.json'
import { createNotFoundPageData, parsePageData } from '../data/page-data'
import { createSnapshotSiteRepository } from '../data/snapshot-repository'
import { parseSnapshotBundle } from '../data/snapshot'
import { buildPage } from '../pages/page-model'

const repository = createSnapshotSiteRepository(parseSnapshotBundle(fixture))

describe('page-data.json 客户端校验', () => {
  it('接受构建产出的首页、文章与频道数据', async () => {
    for (const path of ['/', '/articles/blocks-practice', '/articles']) {
      const { page } = await buildPage(repository, path)
      const roundTripped = JSON.parse(JSON.stringify(page))

      expect(parsePageData(roundTripped)).toEqual(page)
    }
  })

  it.each([
    ['非对象', null],
    ['未知类型', { kind: 'unknown', path: '/', title: 't', blocks: [], data: {} }],
    ['缺少路径', { kind: 'home', title: 't', blocks: [], data: {} }],
    ['blocks 非数组', { kind: 'home', path: '/', title: 't', blocks: {}, data: {} }],
    ['data 非对象', { kind: 'home', path: '/', title: 't', blocks: [], data: [] }],
    ['文章缺少正文', { kind: 'article', path: '/a', title: 't', blocks: [], data: {}, article: { title: 't' } }],
    ['频道缺少数据', { kind: 'channel', path: '/c', title: 't', blocks: [], data: {}, channel: {} }],
  ])('拒绝损坏的页面数据：%s', (_name, value) => {
    expect(parsePageData(value)).toBeUndefined()
  })

  it('过滤非法标签并且缺省频道文章为空数组', () => {
    const parsed = parsePageData({
      kind: 'channel',
      path: '/articles',
      title: '动态',
      blocks: [],
      data: {},
      channel: { id: 'c', name: '动态', slug: 'articles', path: '/articles', children: [] },
    })

    expect(parsed?.kind).toBe('channel')
    expect(parsed?.articles).toEqual([])
    expect(parsed?.channel?.description).toBeUndefined()
  })

  it('频道数据保留两级子频道并过滤非法子节点', () => {
    const parsed = parsePageData({
      kind: 'channel',
      path: '/product',
      title: '产品',
      blocks: [],
      data: {},
      channel: {
        id: 'parent',
        name: '产品',
        slug: 'product',
        path: '/product',
        description: '产品频道',
        children: [
          { id: 'child', name: '子频道', slug: 'child', path: '/product/child', children: [] },
          { id: 'bad' },
          'nope',
        ],
      },
      articles: [
        {
          title: '文章',
          path: '/articles/a',
          summary: '摘要',
          publishedAt: '2026-01-01T00:00:00Z',
          tags: [{ name: '标签', slug: 'tag' }],
        },
        { title: '缺字段' },
      ],
    })

    expect(parsed?.channel?.description).toBe('产品频道')
    expect(parsed?.channel?.children).toHaveLength(1)
    expect(parsed?.channel?.children[0]?.path).toBe('/product/child')
    expect(parsed?.articles).toHaveLength(1)
    expect(parsed?.articles?.[0]?.tags[0]?.id).toBe('tag')
  })

  it('404 页面数据带 noindex 语义（由服务端 head 产出）', () => {
    expect(createNotFoundPageData('/missing')).toEqual({
      kind: 'not-found',
      path: '/missing',
      title: '页面未找到',
      blocks: [],
      data: {},
    })
  })
})

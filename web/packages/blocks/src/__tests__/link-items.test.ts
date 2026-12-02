import { describe, expect, it } from 'vitest'
import { readLinkItems } from '../link-items'

describe('readLinkItems', () => {
  it('保留编辑中的原始字符串，过滤损坏条目', () => {
    // Arrange / Act
    const items = readLinkItems([
      { label: '首页', href: '/' },
      { label: 42, href: 'javascript:alert(1)' },
      'broken',
      null,
    ])

    // Assert：非法 href 由保存前校验报告，编辑器不提前吞掉。
    expect(items).toEqual([
      { label: '首页', href: '/' },
      { label: '', href: 'javascript:alert(1)' },
    ])
  })

  it('非数组输入返回空列表', () => {
    expect(readLinkItems(undefined)).toEqual([])
    expect(readLinkItems({ label: '首页' })).toEqual([])
  })
})

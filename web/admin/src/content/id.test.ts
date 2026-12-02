import { afterEach, describe, expect, it, vi } from 'vitest'
import { generateUuid } from './id'

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('generateUuid', () => {
  it('优先使用 crypto.randomUUID 并生成唯一值', () => {
    const first = generateUuid()
    const second = generateUuid()

    expect(first).toMatch(UUID_PATTERN)
    expect(first).not.toBe(second)
  })

  it('没有 randomUUID 时用 getRandomValues 生成 v4', () => {
    vi.stubGlobal('crypto', {
      getRandomValues: (bytes: Uint8Array) => {
        bytes.fill(0xab)
        return bytes
      },
    })

    expect(generateUuid()).toMatch(UUID_PATTERN)
  })

  it('缺少安全随机数时拒绝生成 id', () => {
    vi.stubGlobal('crypto', undefined)
    expect(() => generateUuid()).toThrow('缺少安全随机数')
  })
})

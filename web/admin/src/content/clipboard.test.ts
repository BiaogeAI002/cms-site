import { afterEach, describe, expect, it, vi } from 'vitest'
import { copyTextToClipboard } from './clipboard'

afterEach(() => {
  Reflect.deleteProperty(navigator, 'clipboard')
  Reflect.deleteProperty(document, 'execCommand')
  vi.restoreAllMocks()
})

describe('copyTextToClipboard', () => {
  it('优先使用异步剪贴板 API', async () => {
    const writeText = vi.fn(async () => undefined)
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })

    await copyTextToClipboard('https://cdn.example.com/a.png')

    expect(writeText).toHaveBeenCalledWith('https://cdn.example.com/a.png')
  })

  it('剪贴板 API 不可用时退回 execCommand', async () => {
    const execCommand = vi.fn(() => true)
    Object.defineProperty(document, 'execCommand', { value: execCommand, configurable: true })

    await copyTextToClipboard('https://cdn.example.com/a.png')

    expect(execCommand).toHaveBeenCalledWith('copy')
  })

  it('execCommand 拒绝时抛出可展示的错误', async () => {
    Object.defineProperty(document, 'execCommand', { value: vi.fn(() => false), configurable: true })

    await expect(copyTextToClipboard('x')).rejects.toThrow('浏览器拒绝了复制操作')
  })
})

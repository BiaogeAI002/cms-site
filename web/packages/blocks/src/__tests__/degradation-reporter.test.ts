import { describe, expect, it, vi } from 'vitest'
import { createConsoleBlockDegradationReporter } from '../degradation-reporter'

describe('createConsoleBlockDegradationReporter', () => {
  it('输出包含区块类型、原因与槽位的 warning', () => {
    const warn = vi.fn()
    const reporter = createConsoleBlockDegradationReporter(warn)

    reporter.report({
      reason: 'disallowed-type',
      mode: 'site',
      type: 'carousel',
      version: '9.9',
      blockId: 'block-1',
      slot: 'actions',
    })

    expect(warn).toHaveBeenCalledTimes(1)
    const [message] = warn.mock.calls[0] as [string, unknown]
    expect(message).toContain('carousel@9.9')
    expect(message).toContain('disallowed-type')
    expect(message).toContain('actions')
  })

  it('缺少类型信息时使用 unknown 占位', () => {
    const warn = vi.fn()
    createConsoleBlockDegradationReporter(warn).report({ reason: 'invalid-block', mode: 'admin' })

    expect(warn.mock.calls[0]?.[0]).toContain('unknown@unknown')
  })
})

import { describe, expect, it } from 'vitest'
import { tokens } from '../tokens'

describe('设计令牌导出', () => {
  it('只暴露 CSS 变量名，便于主题覆盖', () => {
    expect(tokens.color.primary).toBe('var(--cms-color-primary)')
    expect(tokens.space.xxl).toBe('var(--cms-space-6)')
    expect(tokens.radius.full).toBe('var(--cms-radius-full)')
    expect(tokens.lineHeight).toBe('var(--cms-line-height)')
  })
})

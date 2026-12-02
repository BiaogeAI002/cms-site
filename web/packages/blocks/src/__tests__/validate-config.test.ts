import { describe, expect, it } from 'vitest'
import { HERO_BANNER_SCHEMA } from '../builtin-schemas'
import { validateBlockConfig } from '../validate-config'

describe('validateBlockConfig', () => {
  it('合法配置返回空问题列表', () => {
    const issues = validateBlockConfig(HERO_BANNER_SCHEMA, { title: '你好', align: 'center' })

    expect(issues).toEqual([])
  })

  it('缺少必填字段与出现额外字段时给出准确路径', () => {
    const issues = validateBlockConfig(HERO_BANNER_SCHEMA, { subtitle: '副标题', extra: true })
    const paths = issues.map((issue) => issue.path)

    expect(paths).toContain('config.title')
    expect(paths).toContain('config.extra')
  })

  it('拒绝脚本链接与脚本片段', () => {
    const issues = validateBlockConfig(HERO_BANNER_SCHEMA, {
      title: '安全标题',
      subtitle: 'javascript:alert(1)',
    })

    expect(issues.some((issue) => issue.message.includes('脚本'))).toBe(true)
    expect(issues.some((issue) => issue.path === 'config.subtitle')).toBe(true)
  })

  it('字段类型不匹配时报告字段路径', () => {
    const issues = validateBlockConfig(HERO_BANNER_SCHEMA, { title: 42 })

    expect(issues[0]?.path).toBe('config.title')
    expect(issues[0]?.message).toContain('string')
  })
})

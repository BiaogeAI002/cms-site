import { describe, expect, it } from 'vitest'
import { HERO_BANNER_SCHEMA } from '../builtin-schemas'
import type { BlockSchema } from '../types'
import { validateBlockConfig } from '../validate-config'

function schemaWith(configSchema: Record<string, unknown>): BlockSchema {
  return {
    type: 'custom',
    schema_version: '1.0',
    title: '自定义',
    description: '',
    category: 'test',
    config_schema: configSchema,
    slots: [],
    dataRequirement: null,
    deprecated: false,
  }
}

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

  it('拒绝 data:text/html 与 script 片段', () => {
    const dataIssues = validateBlockConfig(HERO_BANNER_SCHEMA, {
      title: '标题',
      subtitle: 'Data:text/html;base64,abc',
    })
    expect(dataIssues.some((issue) => issue.path === 'config.subtitle')).toBe(true)

    const scriptIssues = validateBlockConfig(HERO_BANNER_SCHEMA, {
      title: '标题',
      subtitle: '<SCRIPT>alert(1)</SCRIPT>',
    })
    expect(scriptIssues.some((issue) => issue.path === 'config.subtitle')).toBe(true)
  })

  it('字段类型不匹配时报告字段路径', () => {
    const issues = validateBlockConfig(HERO_BANNER_SCHEMA, { title: 42 })

    expect(issues[0]?.path).toBe('config.title')
    expect(issues[0]?.message).toContain('string')
  })

  it('校验枚举、长度、数字范围与 pattern', () => {
    const schema = schemaWith({
      type: 'object',
      additionalProperties: false,
      properties: {
        mode: { type: 'string', enum: ['a', 'b'] },
        short: { type: 'string', minLength: 3, maxLength: 5 },
        code: { type: 'string', pattern: '^[A-Z]+$' },
        count: { type: 'number', minimum: 1, maximum: 3 },
      },
    })

    const issues = validateBlockConfig(schema, {
      mode: 'c',
      short: 'ab',
      code: 'abc',
      count: 9,
    })
    const paths = issues.map((issue) => issue.path)

    expect(paths).toContain('config.mode')
    expect(paths).toContain('config.short')
    expect(paths).toContain('config.code')
    expect(paths).toContain('config.count')

    expect(validateBlockConfig(schema, { short: 'abcd', code: 'ABC', count: 2 })).toEqual([])
  })

  it('非法 pattern 不会误报内容问题', () => {
    const schema = schemaWith({
      type: 'object',
      properties: { code: { type: 'string', pattern: '(' } },
    })

    expect(validateBlockConfig(schema, { code: 'anything' })).toEqual([])
  })

  it('校验数组 minItems / maxItems / uniqueItems', () => {
    const schema = schemaWith({
      type: 'object',
      properties: {
        tags: { type: 'array', minItems: 2, maxItems: 3, uniqueItems: true, items: { type: 'string' } },
      },
    })

    expect(validateBlockConfig(schema, { tags: ['a'] }).map((issue) => issue.path)).toEqual([
      'config.tags',
    ])
    expect(validateBlockConfig(schema, { tags: ['a', 'a'] }).map((issue) => issue.path)).toEqual([
      'config.tags[1]',
    ])
    expect(
      validateBlockConfig(schema, { tags: ['a', 'b', 'c', 'd'] }).map((issue) => issue.path),
    ).toEqual(['config.tags'])
    expect(validateBlockConfig(schema, { tags: ['a', 'b'] })).toEqual([])
  })

  it('递归校验数组项与对象字段', () => {
    const schema = schemaWith({
      type: 'object',
      additionalProperties: false,
      required: ['items'],
      properties: {
        items: {
          type: 'array',
          items: {
            type: 'object',
            additionalProperties: false,
            required: ['title'],
            properties: { title: { type: 'string', minLength: 1 } },
          },
        },
      },
    })

    const issues = validateBlockConfig(schema, {
      items: [{ title: 'ok' }, { title: '' }, {}],
    })

    expect(issues.map((issue) => issue.path)).toEqual([
      'config.items[1].title',
      'config.items[2].title',
    ])
  })

  it('additionalProperties 为 schema 时逐个校验未知字段', () => {
    const schema = schemaWith({
      type: 'object',
      additionalProperties: { type: 'string' },
      properties: {},
    })

    const issues = validateBlockConfig(schema, { extra: 42 })

    expect(issues[0]?.path).toBe('config.extra')
    expect(validateBlockConfig(schema, { extra: 'ok' })).toEqual([])
  })

  it('支持类型数组与 integer/boolean/null 类型', () => {
    const schema = schemaWith({
      type: 'object',
      properties: {
        mixed: { type: ['string', 'number'] },
        integer: { type: 'integer' },
        flag: { type: 'boolean' },
        nothing: { type: 'null' },
        custom: { type: 'unknown' },
      },
    })

    expect(validateBlockConfig(schema, { mixed: 1, integer: 2, flag: true, nothing: null })).toEqual(
      [],
    )
    expect(validateBlockConfig(schema, { mixed: true, integer: 2.5, flag: 'yes', nothing: 0 })).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: 'config.mixed', message: expect.stringContaining('string | number') }),
        expect.objectContaining({ path: 'config.integer' }),
        expect.objectContaining({ path: 'config.flag' }),
        expect.objectContaining({ path: 'config.nothing' }),
      ]),
    )
    expect(validateBlockConfig(schema, { custom: 'anything' })).toEqual([])
  })

  it('配置不是对象时报告根路径', () => {
    const issues = validateBlockConfig(HERO_BANNER_SCHEMA, 'not-an-object')

    expect(issues[0]?.path).toBe('config')
  })

  it('properties 中的损坏 schema 被忽略，不误报配置', () => {
    const schema = schemaWith({
      type: 'object',
      properties: { title: 'broken-schema' },
    })

    expect(validateBlockConfig(schema, { title: 'anything' })).toEqual([])
  })

  it('required 中的非字符串项被忽略', () => {
    const schema = schemaWith({
      type: 'object',
      properties: { title: { type: 'string' } },
      required: [42, 'title'],
    })

    expect(validateBlockConfig(schema, {})).toEqual([
      { path: 'config.title', message: '缺少必填字段' },
    ])
  })

  it('嵌套数组中的脚本片段也会被拒绝', () => {
    const issues = validateBlockConfig(HERO_BANNER_SCHEMA, {
      title: '标题',
      subtitle: ['javascript:alert(1)', { nested: '<script>x</script>' }],
    })

    expect(issues.map((issue) => issue.path)).toEqual(
      expect.arrayContaining(['config.subtitle[0]', 'config.subtitle[1].nested']),
    )
  })

  it('没有约束的 schema 接受任意对象', () => {
    expect(validateBlockConfig(schemaWith({}), { anything: true })).toEqual([])
  })
})

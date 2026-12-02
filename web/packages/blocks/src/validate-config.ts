import { isRecord } from './guards'
import type { BlockSchema } from './types'

export interface ConfigValidationIssue {
  readonly path: string
  readonly message: string
}

/**
 * 校验区块 config 是否符合该版本 config_schema 的常用关键字子集。
 *
 * 覆盖 type / required / properties / additionalProperties / items / enum /
 * minLength / maxLength / pattern / minimum / maximum / minItems / maxItems /
 * uniqueItems；完整 JSON Schema 校验在 M2 由服务端负责，前端如需更严格校验可替换为 ajv。
 *
 * 同时拒绝脚本链接与脚本片段：首版不允许自定义 HTML/JS（spec 6.3），
 * 即使 JSON Schema 没有约束字符串内容，也不能让 `javascript:` 进入区块配置。
 */
export function validateBlockConfig(schema: BlockSchema, config: unknown): ConfigValidationIssue[] {
  const issues: ConfigValidationIssue[] = []
  validateValue(schema.config_schema, config, 'config', issues)
  collectUnsafeValues(config, 'config', issues)
  return issues
}

function validateValue(
  rawSchema: unknown,
  value: unknown,
  path: string,
  issues: ConfigValidationIssue[],
): void {
  if (!isRecord(rawSchema)) return

  if (!matchesDeclaredType(rawSchema.type, value)) {
    issues.push({ path, message: `类型应为 ${describeType(rawSchema.type)}` })
    return
  }

  if (Array.isArray(rawSchema.enum) && !rawSchema.enum.some((item) => item === value)) {
    issues.push({ path, message: '取值不在允许的枚举内' })
  }

  if (typeof value === 'string') {
    validateStringConstraints(rawSchema, value, path, issues)
  }

  if (typeof value === 'number') {
    if (typeof rawSchema.minimum === 'number' && value < rawSchema.minimum) {
      issues.push({ path, message: `不能小于 ${rawSchema.minimum}` })
    }
    if (typeof rawSchema.maximum === 'number' && value > rawSchema.maximum) {
      issues.push({ path, message: `不能大于 ${rawSchema.maximum}` })
    }
  }

  if (Array.isArray(value)) {
    if (typeof rawSchema.minItems === 'number' && value.length < rawSchema.minItems) {
      issues.push({ path, message: `至少需要 ${rawSchema.minItems} 项` })
    }
    if (typeof rawSchema.maxItems === 'number' && value.length > rawSchema.maxItems) {
      issues.push({ path, message: `最多允许 ${rawSchema.maxItems} 项` })
    }
    if (rawSchema.uniqueItems === true) {
      const seen = new Set<string>()
      value.forEach((item, index) => {
        const serialized = JSON.stringify(item)
        if (seen.has(serialized)) {
          issues.push({ path: `${path}[${index}]`, message: '数组项不能重复' })
        }
        seen.add(serialized)
      })
    }
    if (rawSchema.items !== undefined) {
      value.forEach((item, index) => {
        validateValue(rawSchema.items, item, `${path}[${index}]`, issues)
      })
    }
  }

  if (isRecord(value)) {
    validateObjectConstraints(rawSchema, value, path, issues)
  }
}

function validateStringConstraints(
  schema: Record<string, unknown>,
  value: string,
  path: string,
  issues: ConfigValidationIssue[],
): void {
  if (typeof schema.minLength === 'number' && value.length < schema.minLength) {
    issues.push({ path, message: `长度不能小于 ${schema.minLength}` })
  }
  if (typeof schema.maxLength === 'number' && value.length > schema.maxLength) {
    issues.push({ path, message: `长度不能大于 ${schema.maxLength}` })
  }
  if (typeof schema.pattern === 'string') {
    try {
      if (!new RegExp(schema.pattern).test(value)) {
        issues.push({ path, message: `不匹配格式 ${schema.pattern}` })
      }
    } catch {
      // 非法 pattern 属于服务端 schema 错误，前端不据此误报内容问题。
    }
  }
}

function validateObjectConstraints(
  schema: Record<string, unknown>,
  value: Record<string, unknown>,
  path: string,
  issues: ConfigValidationIssue[],
): void {
  const properties = isRecord(schema.properties) ? schema.properties : {}
  const required = Array.isArray(schema.required)
    ? schema.required.filter((key): key is string => typeof key === 'string')
    : []

  for (const key of required) {
    if (!(key in value)) {
      issues.push({ path: `${path}.${key}`, message: '缺少必填字段' })
    }
  }

  for (const [key, childValue] of Object.entries(value)) {
    if (key in properties) {
      validateValue(properties[key], childValue, `${path}.${key}`, issues)
      continue
    }
    if (schema.additionalProperties === false) {
      issues.push({ path: `${path}.${key}`, message: '不允许的额外字段' })
      continue
    }
    if (isRecord(schema.additionalProperties)) {
      validateValue(schema.additionalProperties, childValue, `${path}.${key}`, issues)
    }
  }
}

function matchesDeclaredType(declared: unknown, value: unknown): boolean {
  if (declared === undefined) return true
  if (Array.isArray(declared)) {
    return declared.some((item) => typeof item === 'string' && matchesType(item, value))
  }
  return typeof declared === 'string' ? matchesType(declared, value) : true
}

function matchesType(expected: string, value: unknown): boolean {
  switch (expected) {
    case 'object':
      return isRecord(value)
    case 'array':
      return Array.isArray(value)
    case 'string':
      return typeof value === 'string'
    case 'number':
      return typeof value === 'number' && Number.isFinite(value)
    case 'integer':
      return typeof value === 'number' && Number.isInteger(value)
    case 'boolean':
      return typeof value === 'boolean'
    case 'null':
      return value === null
    default:
      return true
  }
}

function describeType(declared: unknown): string {
  if (typeof declared === 'string') return declared
  if (Array.isArray(declared)) return declared.filter((item) => typeof item === 'string').join(' | ')
  return '未知'
}

function collectUnsafeValues(value: unknown, path: string, issues: ConfigValidationIssue[]): void {
  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase()
    if (normalized.startsWith('javascript:') || normalized.startsWith('data:text/html')) {
      issues.push({ path, message: '首版禁止在区块配置中保存脚本链接' })
    }
    if (normalized.includes('<script')) {
      issues.push({ path, message: '首版禁止在区块配置中保存脚本片段' })
    }
    return
  }

  if (Array.isArray(value)) {
    value.forEach((item, index) => {
      collectUnsafeValues(item, `${path}[${index}]`, issues)
    })
    return
  }

  if (isRecord(value)) {
    for (const [key, child] of Object.entries(value)) {
      collectUnsafeValues(child, `${path}.${key}`, issues)
    }
  }
}

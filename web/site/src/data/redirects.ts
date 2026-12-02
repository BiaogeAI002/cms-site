import { isRecord } from '@cms/blocks'
import type { RedirectRecord } from './types'

/** 契约 Path 的格式约束；重定向两端都必须是站点内绝对路径。 */
const PATH_PATTERN = /^\/[a-z0-9/_-]*$/

export class RedirectValidationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'RedirectValidationError'
  }
}

/**
 * 重定向输入兼容两种来源：
 * - 公开端 `GET /public/v1/redirects` 的 `{items: Redirect[]}`；
 * - M3 发布产物 `redirects.json` 的 `Redirect[]` 数组。
 * 结构非法直接抛错，让构建失败而不是把坏规则部署上线。
 */
export function parseRedirects(value: unknown): RedirectRecord[] {
  if (value === undefined || value === null) return []

  const rawItems = Array.isArray(value) ? value : isRecord(value) && Array.isArray(value.items) ? value.items : null
  if (!rawItems) {
    throw new RedirectValidationError('重定向数据必须是数组或 {items: Redirect[]}')
  }

  const redirects = rawItems.map((item, index) => parseRedirect(item, index))
  assertNoChains(redirects)
  return sortRedirects(redirects)
}

function parseRedirect(value: unknown, index: number): RedirectRecord {
  if (!isRecord(value)) {
    throw new RedirectValidationError(`第 ${index + 1} 条重定向不是对象`)
  }

  const { from_path: fromPath, to_path: toPath, status_code: statusCode } = value
  if (typeof fromPath !== 'string' || !PATH_PATTERN.test(fromPath)) {
    throw new RedirectValidationError(`第 ${index + 1} 条重定向的 from_path 非法`)
  }
  if (typeof toPath !== 'string' || !PATH_PATTERN.test(toPath)) {
    throw new RedirectValidationError(`第 ${index + 1} 条重定向的 to_path 非法`)
  }
  if (statusCode !== 301) {
    throw new RedirectValidationError(`第 ${index + 1} 条重定向的 status_code 必须是 301`)
  }
  if (fromPath === toPath) {
    throw new RedirectValidationError(`重定向 ${fromPath} 指向自身，会形成循环`)
  }

  return Object.freeze({ fromPath, toPath, statusCode: 301 as const })
}

/**
 * 每个旧路径只登记一次并直接指向最终路径（spec 8.4）。
 * 目标路径若同时是另一条规则的来源，说明存在链式跳转，直接拒绝。
 */
function assertNoChains(redirects: readonly RedirectRecord[]): void {
  const sources = new Set<string>()
  for (const redirect of redirects) {
    if (sources.has(redirect.fromPath)) {
      throw new RedirectValidationError(`重定向来源 ${redirect.fromPath} 重复登记`)
    }
    sources.add(redirect.fromPath)
  }

  for (const redirect of redirects) {
    if (sources.has(redirect.toPath)) {
      throw new RedirectValidationError(
        `重定向 ${redirect.fromPath} → ${redirect.toPath} 形成链式跳转，必须直接指向最终路径`,
      )
    }
  }
}

export function sortRedirects(redirects: readonly RedirectRecord[]): RedirectRecord[] {
  return [...redirects].sort((left, right) => left.fromPath.localeCompare(right.fromPath))
}

import { isRecord } from './guards'
import type { LinkItem } from './types'

/**
 * 编辑器读取链接数组时只做类型收敛，不提前丢弃非法 href；
 * 让运营看到原始值并修正，最终保存前由 validateBlockConfig 报错。
 */
export function readLinkItems(value: unknown): LinkItem[] {
  if (!Array.isArray(value)) return []

  return value.flatMap((item): LinkItem[] => {
    if (!isRecord(item)) return []
    return [
      {
        label: typeof item.label === 'string' ? item.label : '',
        href: typeof item.href === 'string' ? item.href : '',
      },
    ]
  })
}

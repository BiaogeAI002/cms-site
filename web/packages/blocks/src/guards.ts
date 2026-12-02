/** 判断值是否为普通对象（排除 null 与数组），用于处理来自 API 的未信任 JSON。 */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

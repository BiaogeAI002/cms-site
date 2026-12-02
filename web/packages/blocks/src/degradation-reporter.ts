import type { BlockDegradationEvent, BlockDegradationReporter } from './types'

/**
 * 默认降级上报：开发与 SSG 构建时输出 warning，便于日志/构建产物定位未知区块。
 * 生产环境可由调用方注入 metrics reporter 替换，渲染层不直接依赖具体监控实现。
 */
export function createConsoleBlockDegradationReporter(
  warn: (message: string, event: BlockDegradationEvent) => void = (message, event) =>
    console.warn(message, event),
): BlockDegradationReporter {
  return {
    report(event) {
      const target = `${event.type ?? 'unknown'}@${event.version ?? 'unknown'}`
      warn(
        `[cms-blocks] 区块降级：${target}（${event.reason}${event.slot ? `，槽位 ${event.slot}` : ''}）`,
        event,
      )
    },
  }
}

export const consoleBlockDegradationReporter = createConsoleBlockDegradationReporter()

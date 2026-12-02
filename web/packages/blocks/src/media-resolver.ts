import type { BlockMediaResolver } from './types'

/**
 * M2 mock 媒体解析：把旧区块 config 中的 media id 映射为本地/演示图片地址。
 * M4 接公开端媒体引用后由服务端返回最终 URL，这里只作为可替换实现。
 */
export function createMockMediaResolver(
  mapping: Readonly<Record<string, string>>,
): BlockMediaResolver {
  return {
    resolveImageUrl(mediaId) {
      return mapping[mediaId]
    },
  }
}

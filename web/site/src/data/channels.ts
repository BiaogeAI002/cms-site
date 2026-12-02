import type { ChannelView } from './types'

/** 把两级频道树展开为列表，路由枚举与 findChannelByPath 都需要包含子频道。 */
export function flattenChannels(channels: readonly ChannelView[]): ChannelView[] {
  const flattened: ChannelView[] = []
  const visit = (nodes: readonly ChannelView[]): void => {
    for (const node of nodes) {
      flattened.push(node)
      visit(node.children)
    }
  }
  visit(channels)
  return flattened
}

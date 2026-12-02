<script setup lang="ts">
import { computed } from 'vue'
import { isRecord } from '../../guards'
import type { BlockViewProps } from '../../types'

interface RichTextEntry {
  kind: 'paragraph' | 'heading' | 'list_item'
  text: string
}

interface Segment {
  kind: 'paragraph' | 'heading' | 'list'
  text?: string
  items?: string[]
}

const props = defineProps<BlockViewProps>()

const entries = computed<RichTextEntry[]>(() => {
  const rawBlocks = props.config.blocks
  if (!Array.isArray(rawBlocks)) return []

  return rawBlocks.flatMap((item): RichTextEntry[] => {
    if (!isRecord(item)) return []
    const kind = item.kind
    const text = item.text
    if ((kind !== 'paragraph' && kind !== 'heading' && kind !== 'list_item') || typeof text !== 'string') {
      return []
    }
    const trimmed = text.trim()
    return trimmed.length > 0 ? [{ kind, text: trimmed }] : []
  })
})

// 连续的列表项合并成一个 ul；标题与段落各自独立，保证渲染结构稳定。
const segments = computed<Segment[]>(() => {
  const result: Segment[] = []
  let listItems: string[] = []

  const flushList = (): void => {
    if (listItems.length > 0) {
      result.push({ kind: 'list', items: listItems })
      listItems = []
    }
  }

  for (const entry of entries.value) {
    if (entry.kind === 'list_item') {
      listItems.push(entry.text)
      continue
    }
    flushList()
    result.push({ kind: entry.kind, text: entry.text })
  }
  flushList()

  return result
})
</script>

<template>
  <section
    class="cms-rich-text"
    :data-block-type="block.type"
    :data-block-version="block.schema_version"
  >
    <template v-for="(segment, index) in segments" :key="index">
      <h2 v-if="segment.kind === 'heading'" class="cms-rich-text__heading">{{ segment.text }}</h2>
      <p v-else-if="segment.kind === 'paragraph'" class="cms-rich-text__paragraph">
        {{ segment.text }}
      </p>
      <ul v-else class="cms-rich-text__list">
        <li v-for="(item, itemIndex) in segment.items ?? []" :key="`${itemIndex}-${item}`">
          {{ item }}
        </li>
      </ul>
    </template>
    <p v-if="segments.length === 0" class="cms-rich-text__empty">暂无正文内容。</p>
  </section>
</template>

<style scoped>
.cms-rich-text {
  max-width: 760px;
  margin: 0 auto;
  padding: var(--cms-space-5) var(--cms-space-4);
  color: var(--cms-color-text);
  font-family: var(--cms-font-family);
  line-height: var(--cms-line-height);
}

.cms-rich-text__heading {
  margin: var(--cms-space-5) 0 var(--cms-space-3);
  font-size: var(--cms-font-size-lg);
}

.cms-rich-text__paragraph {
  margin: 0 0 var(--cms-space-3);
  color: var(--cms-color-text-muted);
}

.cms-rich-text__list {
  margin: 0 0 var(--cms-space-3);
  padding-left: var(--cms-space-5);
  color: var(--cms-color-text-muted);
}

.cms-rich-text__empty {
  margin: 0;
  color: var(--cms-color-text-muted);
}
</style>

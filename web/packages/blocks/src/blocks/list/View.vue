<script setup lang="ts">
import { computed } from 'vue'
import { isRecord } from '../../guards'
import { safeHref } from '../../safe-url'
import type { BlockViewProps } from '../../types'

interface ListItem {
  title: string
  description: string
  href?: string
}

const props = defineProps<BlockViewProps>()

const title = computed(() => readString('title'))
const layout = computed(() => (props.config.layout === 'stack' ? 'stack' : 'grid'))
const emptyText = computed(() => readString('empty_text') || '暂无内容。')

// 解析器按区块 id 注入 `{ items }`；兼容直接传数组，便于测试与 M4 适配。
const items = computed<ListItem[]>(() => {
  const source = Array.isArray(props.data)
    ? props.data
    : isRecord(props.data) && Array.isArray(props.data.items)
      ? props.data.items
      : []

  return source.flatMap((item): ListItem[] => {
    if (!isRecord(item)) return []
    const itemTitle = typeof item.title === 'string' ? item.title.trim() : ''
    if (itemTitle.length === 0) return []

    return [
      {
        title: itemTitle,
        description: typeof item.description === 'string' ? item.description.trim() : '',
        href: safeHref(item.href),
      },
    ]
  })
})

function readString(key: string): string {
  const value = props.config[key]
  return typeof value === 'string' ? value.trim() : ''
}
</script>

<template>
  <section
    class="cms-list"
    :data-block-type="block.type"
    :data-block-version="block.schema_version"
  >
    <h2 v-if="title" class="cms-list__title">{{ title }}</h2>
    <ul v-if="items.length > 0" class="cms-list__items" :class="`cms-list__items--${layout}`">
      <li v-for="(item, index) in items" :key="`${item.title}-${index}`" class="cms-list__item">
        <a v-if="item.href" class="cms-list__link" :href="item.href">{{ item.title }}</a>
        <span v-else class="cms-list__link">{{ item.title }}</span>
        <p v-if="item.description" class="cms-list__description">{{ item.description }}</p>
      </li>
    </ul>
    <p v-else class="cms-list__empty">{{ emptyText }}</p>
  </section>
</template>

<style scoped>
.cms-list {
  max-width: 1080px;
  margin: 0 auto;
  padding: var(--cms-space-5) var(--cms-space-4);
  font-family: var(--cms-font-family);
}

.cms-list__title {
  margin: 0 0 var(--cms-space-4);
  font-size: var(--cms-font-size-lg);
}

.cms-list__items {
  display: grid;
  gap: var(--cms-space-3);
  margin: 0;
  padding: 0;
  list-style: none;
}

.cms-list__items--grid {
  grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
}

.cms-list__item {
  padding: var(--cms-space-4);
  border: 1px solid var(--cms-color-border);
  border-radius: var(--cms-radius-md);
  background: var(--cms-color-surface);
}

.cms-list__link {
  color: var(--cms-color-text);
  font-weight: 600;
  text-decoration: none;
}

a.cms-list__link:hover {
  color: var(--cms-color-primary);
}

.cms-list__description {
  margin: var(--cms-space-2) 0 0;
  color: var(--cms-color-text-muted);
  font-size: var(--cms-font-size-sm);
}

.cms-list__empty {
  margin: 0;
  color: var(--cms-color-text-muted);
}
</style>

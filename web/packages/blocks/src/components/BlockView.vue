<script setup lang="ts">
import { computed } from 'vue'
import { isRecord } from '../guards'
import type { BlockNode, BlockSchema } from '../types'

const props = defineProps<{
  block: BlockNode
  schema: BlockSchema
}>()

const config = computed<Record<string, unknown>>(() =>
  isRecord(props.block.config) ? props.block.config : {},
)

// 运营填写的标题优先；缺失或为空时回退到 schema 标题，避免出现空标题区块。
const heading = computed(() => {
  const title = config.value.title
  return typeof title === 'string' && title.trim().length > 0 ? title : props.schema.title
})
</script>

<template>
  <section
    class="cms-block-view"
    :data-block-type="schema.type"
    :data-block-version="schema.schema_version"
  >
    <span class="cms-block-view__badge">{{ schema.type }}@{{ schema.schema_version }}</span>
    <h2 class="cms-block-view__title">{{ heading }}</h2>
    <p class="cms-block-view__placeholder">区块视图占位：M2 将按区块类型渲染正式组件。</p>
    <slot />
  </section>
</template>

<style scoped>
.cms-block-view {
  margin: var(--cms-space-4, 1rem) 0;
  font-family: var(--cms-font-family, sans-serif);
}

.cms-block-view__badge {
  display: inline-block;
  padding: 2px 8px;
  border-radius: var(--cms-radius-full, 999px);
  background: var(--cms-color-bg, #f4f6f9);
  color: var(--cms-color-text-muted, #5f6b7a);
  font-size: 0.75rem;
}

.cms-block-view__title {
  margin: var(--cms-space-2, 0.5rem) 0;
  color: var(--cms-color-text, #1f2933);
  font-size: var(--cms-font-size-lg, 1.25rem);
}

.cms-block-view__placeholder {
  margin: 0;
  color: var(--cms-color-text-muted, #5f6b7a);
  font-size: var(--cms-font-size-sm, 0.875rem);
}
</style>

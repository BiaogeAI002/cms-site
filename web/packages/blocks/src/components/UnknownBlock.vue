<script setup lang="ts">
import { computed } from 'vue'
import type { BlockNode } from '../types'

const props = withDefaults(
  defineProps<{
    block?: BlockNode
    reason?: 'unknown-type' | 'depth-exceeded'
  }>(),
  { reason: 'unknown-type' },
)

const label = computed(() => {
  const type =
    typeof props.block?.type === 'string' && props.block.type.length > 0
      ? props.block.type
      : 'unknown'
  const version =
    typeof props.block?.schema_version === 'string' && props.block.schema_version.length > 0
      ? props.block.schema_version
      : 'unknown'
  return `${type}@${version}`
})

const hint = computed(() =>
  props.reason === 'depth-exceeded'
    ? '区块嵌套超过允许深度，已停止继续渲染，其余内容不受影响。'
    : '该区块未在本地注册表中登记，已按安全占位渲染；请升级前端或检查区块协议版本。',
)
</script>

<template>
  <section class="cms-unknown-block" role="note" data-testid="unknown-block">
    <p class="cms-unknown-block__title">未知区块（{{ label }}）</p>
    <p class="cms-unknown-block__hint">{{ hint }}</p>
  </section>
</template>

<style scoped>
.cms-unknown-block {
  margin: var(--cms-space-4, 1rem) 0;
  padding: var(--cms-space-4, 1rem);
  border: 1px dashed var(--cms-color-border, #b8c2cc);
  border-radius: var(--cms-radius-sm, 6px);
  background: var(--cms-color-bg, #f4f6f9);
  color: var(--cms-color-text-muted, #5f6b7a);
  font-family: var(--cms-font-family, sans-serif);
}

.cms-unknown-block__title {
  margin: 0 0 var(--cms-space-2, 0.5rem);
  color: var(--cms-color-text, #1f2933);
  font-size: var(--cms-font-size-md, 1rem);
  font-weight: 600;
}

.cms-unknown-block__hint {
  margin: 0;
  font-size: var(--cms-font-size-sm, 0.875rem);
  line-height: var(--cms-line-height, 1.6);
}
</style>

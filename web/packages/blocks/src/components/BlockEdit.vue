<script setup lang="ts">
import type { BlockNode, BlockSchema } from '../types'

defineProps<{
  block: BlockNode
  schema: BlockSchema
}>()
</script>

<template>
  <div class="cms-block-edit" data-testid="block-edit">
    <p class="cms-block-edit__title">编辑占位：{{ schema.title }}</p>
    <p class="cms-block-edit__meta">
      {{ schema.type }}@{{ schema.schema_version }} · 区块 id：{{ block.id ?? '未生成' }}
    </p>
    <p class="cms-block-edit__hint">
      M2 将按 config_schema 生成配置表单；前端不硬编码区块字段。
    </p>
  </div>
</template>

<style scoped>
.cms-block-edit {
  padding: var(--cms-space-4, 1rem);
  border: 1px solid var(--cms-color-border, #d5dde7);
  border-radius: var(--cms-radius-md, 10px);
  background: var(--cms-color-surface, #ffffff);
  font-family: var(--cms-font-family, sans-serif);
}

.cms-block-edit__title {
  margin: 0 0 var(--cms-space-2, 0.5rem);
  font-weight: 600;
}

.cms-block-edit__meta {
  margin: 0 0 var(--cms-space-2, 0.5rem);
  color: var(--cms-color-text-muted, #5f6b7a);
  font-size: var(--cms-font-size-sm, 0.875rem);
}

.cms-block-edit__hint {
  margin: 0;
  color: var(--cms-color-text-muted, #5f6b7a);
  font-size: var(--cms-font-size-sm, 0.875rem);
}
</style>

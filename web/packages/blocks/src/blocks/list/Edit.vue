<script setup lang="ts">
import { computed } from 'vue'
import SchemaForm from '../../components/SchemaForm.vue'
import { isRecord } from '../../guards'
import type { BlockEditProps } from '../../types'

const props = defineProps<BlockEditProps>()
const emit = defineEmits<{ 'update:config': [value: Record<string, unknown>] }>()

const prefix = `${props.block.id ?? props.schema.type}-${props.schema.schema_version}`

const dataCount = computed(() => {
  const source = Array.isArray(props.data)
    ? props.data
    : isRecord(props.data) && Array.isArray(props.data.items)
      ? props.data.items
      : []
  return source.length
})
</script>

<template>
  <div class="cms-list-edit">
    <SchemaForm
      :schema="schema.config_schema"
      :model-value="config"
      :id-prefix="prefix"
      @update:model-value="emit('update:config', $event)"
    />
    <p class="cms-list-edit__note">
      列表内容由页面级 BlockDataResolver 按 dataRequirement 批量注入，区块本身不发起请求。
    </p>
    <p class="cms-list-edit__count">当前预览数据：{{ dataCount }} 条</p>
  </div>
</template>

<style scoped>
.cms-list-edit {
  display: grid;
  gap: var(--cms-space-3);
}

.cms-list-edit__note,
.cms-list-edit__count {
  margin: 0;
  color: var(--cms-color-text-muted);
  font-size: var(--cms-font-size-sm);
}
</style>

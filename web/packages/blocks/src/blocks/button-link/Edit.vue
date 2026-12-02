<script setup lang="ts">
import SchemaForm from '../../components/SchemaForm.vue'
import type { BlockEditProps } from '../../types'

const props = defineProps<BlockEditProps>()
const emit = defineEmits<{ 'update:config': [value: Record<string, unknown>] }>()

const prefix = `${props.block.id ?? props.schema.type}-${props.schema.schema_version}`
</script>

<template>
  <SchemaForm
    :schema="schema.config_schema"
    :model-value="config"
    :id-prefix="prefix"
    @update:model-value="emit('update:config', $event)"
  />
</template>

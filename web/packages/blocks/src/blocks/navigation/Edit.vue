<script setup lang="ts">
import { computed } from 'vue'
import LinkListEditor from '../../components/LinkListEditor.vue'
import SchemaForm from '../../components/SchemaForm.vue'
import { readLinkItems } from '../../link-items'
import type { BlockEditProps, LinkItem } from '../../types'

const props = defineProps<BlockEditProps>()
const emit = defineEmits<{ 'update:config': [value: Record<string, unknown>] }>()

const prefix = `${props.block.id ?? props.schema.type}-${props.schema.schema_version}`
const links = computed<LinkItem[]>(() => readLinkItems(props.config.items))

function updateLinks(next: LinkItem[]): void {
  emit('update:config', { ...props.config, items: next })
}
</script>

<template>
  <div class="cms-navigation-edit">
    <SchemaForm
      :schema="schema.config_schema"
      :model-value="config"
      :id-prefix="prefix"
      @update:model-value="emit('update:config', $event)"
    />
    <section class="cms-navigation-edit__links">
      <h3>导航项</h3>
      <LinkListEditor :items="links" @update:items="updateLinks" />
    </section>
  </div>
</template>

<style scoped>
.cms-navigation-edit {
  display: grid;
  gap: var(--cms-space-4);
}

.cms-navigation-edit__links {
  display: grid;
  gap: var(--cms-space-2);
}

.cms-navigation-edit__links h3 {
  margin: 0;
  font-size: var(--cms-font-size-md);
}
</style>

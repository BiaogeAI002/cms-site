<script setup lang="ts">
import { computed } from 'vue'
import { safeHref } from '../../safe-url'
import type { BlockViewProps } from '../../types'

const props = defineProps<BlockViewProps>()

const label = computed(() => {
  const value = props.config.label
  return typeof value === 'string' ? value.trim() : ''
})
const href = computed(() => safeHref(props.config.href))
const variant = computed(() => (props.config.variant === 'secondary' ? 'secondary' : 'primary'))
</script>

<template>
  <span
    class="cms-button-link"
    :data-block-type="block.type"
    :data-block-version="block.schema_version"
  >
    <a v-if="label && href" class="cms-button-link__anchor" :class="`cms-button-link__anchor--${variant}`" :href="href">
      {{ label }}
    </a>
    <span
      v-else
      class="cms-button-link__invalid"
      :data-cms-degraded-link="label || 'empty'"
      role="note"
    >
      {{ label || '按钮链接缺失' }}
    </span>
  </span>
</template>

<style scoped>
.cms-button-link {
  display: inline-flex;
}

.cms-button-link__anchor {
  display: inline-flex;
  align-items: center;
  padding: var(--cms-space-2) var(--cms-space-4);
  border: 1px solid transparent;
  border-radius: var(--cms-radius-sm);
  font-family: var(--cms-font-family);
  font-weight: 600;
  text-decoration: none;
}

.cms-button-link__anchor--primary {
  background: var(--cms-color-primary);
  color: var(--cms-color-primary-contrast);
}

.cms-button-link__anchor--secondary {
  border-color: var(--cms-color-border);
  background: var(--cms-color-surface);
  color: var(--cms-color-primary);
}

.cms-button-link__invalid {
  color: var(--cms-color-danger);
  font-size: var(--cms-font-size-sm);
}
</style>

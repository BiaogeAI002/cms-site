<script setup lang="ts">
import { computed } from 'vue'
import type { ButtonSize, ButtonVariant } from '../types'

const props = withDefaults(
  defineProps<{
    variant?: ButtonVariant
    size?: ButtonSize
    type?: 'button' | 'submit' | 'reset'
    disabled?: boolean
  }>(),
  {
    variant: 'primary',
    size: 'md',
    type: 'button',
    disabled: false,
  },
)

const emit = defineEmits<{ click: [event: MouseEvent] }>()

const classes = computed(() => [
  'cms-button',
  `cms-button--${props.variant}`,
  `cms-button--${props.size}`,
])

function handleClick(event: MouseEvent): void {
  // 禁用时浏览器不会派发点击；这里再兜底一次，避免通过程序触发时误报操作。
  if (props.disabled) return
  emit('click', event)
}
</script>

<template>
  <button :type="type" :class="classes" :disabled="disabled" @click="handleClick">
    <slot />
  </button>
</template>

<style scoped>
.cms-button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: var(--cms-space-2);
  border: 1px solid transparent;
  border-radius: var(--cms-radius-sm);
  font-family: var(--cms-font-family);
  font-weight: 600;
  line-height: 1.2;
  cursor: pointer;
  transition:
    background-color 120ms ease,
    border-color 120ms ease,
    color 120ms ease;
}

.cms-button:focus-visible {
  outline: 2px solid var(--cms-color-focus);
  outline-offset: 2px;
}

.cms-button:disabled {
  cursor: not-allowed;
  opacity: 0.55;
}

.cms-button--md {
  padding: var(--cms-space-2) var(--cms-space-4);
  font-size: var(--cms-font-size-md);
}

.cms-button--sm {
  padding: var(--cms-space-1) var(--cms-space-3);
  font-size: var(--cms-font-size-sm);
}

.cms-button--primary {
  background: var(--cms-color-primary);
  color: var(--cms-color-primary-contrast);
}

.cms-button--primary:hover:not(:disabled) {
  background: var(--cms-color-primary-hover);
}

.cms-button--secondary {
  background: var(--cms-color-surface);
  border-color: var(--cms-color-border);
  color: var(--cms-color-primary);
}

.cms-button--secondary:hover:not(:disabled) {
  border-color: var(--cms-color-primary);
}

.cms-button--ghost {
  background: transparent;
  color: var(--cms-color-primary);
}

.cms-button--ghost:hover:not(:disabled) {
  background: var(--cms-color-bg);
}
</style>

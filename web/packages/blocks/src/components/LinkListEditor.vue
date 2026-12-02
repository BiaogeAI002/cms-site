<script setup lang="ts">
import type { LinkItem } from '../types'

const props = defineProps<{ items: readonly LinkItem[] }>()
const emit = defineEmits<{ 'update:items': [items: LinkItem[]] }>()

function updateItem(index: number, field: 'label' | 'href', event: Event): void {
  const target = event.target
  const value = target instanceof HTMLInputElement ? target.value : ''
  const next = props.items.map((item, itemIndex) =>
    itemIndex === index ? { ...item, [field]: value } : item,
  )
  emit('update:items', next)
}

function addItem(): void {
  emit('update:items', [...props.items, { label: '', href: '' }])
}

function removeItem(index: number): void {
  emit('update:items', props.items.filter((_, itemIndex) => itemIndex !== index))
}
</script>

<template>
  <div class="cms-link-list">
    <p v-if="items.length === 0" class="cms-link-list__empty">还没有链接，点击下方按钮添加。</p>

    <div v-for="(item, index) in items" :key="index" class="cms-link-list__row" data-testid="link-item">
      <label class="cms-link-list__field">
        <span>链接文字</span>
        <input
          type="text"
          :value="item.label"
          data-field="label"
          :aria-label="`链接文字 ${index + 1}`"
          @input="updateItem(index, 'label', $event)"
        />
      </label>
      <label class="cms-link-list__field">
        <span>链接地址</span>
        <input
          type="text"
          :value="item.href"
          data-field="href"
          :aria-label="`链接地址 ${index + 1}`"
          @input="updateItem(index, 'href', $event)"
        />
      </label>
      <button type="button" class="cms-link-list__remove" @click="removeItem(index)">
        删除
      </button>
    </div>

    <button type="button" class="cms-link-list__add" @click="addItem">添加链接</button>
  </div>
</template>

<style scoped>
.cms-link-list {
  display: grid;
  gap: var(--cms-space-2);
}

.cms-link-list__row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) auto;
  gap: var(--cms-space-2);
  align-items: end;
}

.cms-link-list__field {
  display: grid;
  gap: var(--cms-space-1);
  font-size: var(--cms-font-size-sm);
}

.cms-link-list__field input {
  width: 100%;
  padding: var(--cms-space-2);
  border: 1px solid var(--cms-color-border);
  border-radius: var(--cms-radius-sm);
  font: inherit;
}

.cms-link-list__remove,
.cms-link-list__add {
  padding: var(--cms-space-2) var(--cms-space-3);
  border: 1px solid var(--cms-color-border);
  border-radius: var(--cms-radius-sm);
  background: var(--cms-color-surface);
  color: var(--cms-color-text);
  font: inherit;
  cursor: pointer;
}

.cms-link-list__remove {
  color: var(--cms-color-danger);
}

.cms-link-list__add {
  justify-self: start;
  color: var(--cms-color-primary);
}

.cms-link-list__empty {
  margin: 0;
  color: var(--cms-color-text-muted);
  font-size: var(--cms-font-size-sm);
}

@media (max-width: 600px) {
  .cms-link-list__row {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>

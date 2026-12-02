<script setup lang="ts">
import { computed } from 'vue'
import { isRecord } from '../../guards'
import type { BlockEditProps } from '../../types'

type RichTextKind = 'paragraph' | 'heading' | 'list_item'

interface RichTextEntry {
  kind: RichTextKind
  text: string
}

const KIND_OPTIONS: readonly { value: RichTextKind; label: string }[] = [
  { value: 'paragraph', label: '段落' },
  { value: 'heading', label: '小标题' },
  { value: 'list_item', label: '列表项' },
]

const props = defineProps<BlockEditProps>()
const emit = defineEmits<{ 'update:config': [value: Record<string, unknown>] }>()

const rows = computed<RichTextEntry[]>(() => {
  const rawBlocks = props.config.blocks
  if (!Array.isArray(rawBlocks)) return []

  return rawBlocks.flatMap((item): RichTextEntry[] => {
    if (!isRecord(item)) return []
    const kind = isRichTextKind(item.kind) ? item.kind : 'paragraph'
    return [{ kind, text: typeof item.text === 'string' ? item.text : '' }]
  })
})

function isRichTextKind(value: unknown): value is RichTextKind {
  return value === 'paragraph' || value === 'heading' || value === 'list_item'
}

function updateRows(next: RichTextEntry[]): void {
  emit('update:config', { ...props.config, blocks: next })
}

function updateKind(index: number, event: Event): void {
  const target = event.target
  const value = target instanceof HTMLSelectElement ? target.value : ''
  if (!isRichTextKind(value)) return
  updateRows(rows.value.map((row, rowIndex) => (rowIndex === index ? { ...row, kind: value } : row)))
}

function updateText(index: number, event: Event): void {
  const target = event.target
  const value =
    target instanceof HTMLTextAreaElement || target instanceof HTMLInputElement ? target.value : ''
  updateRows(rows.value.map((row, rowIndex) => (rowIndex === index ? { ...row, text: value } : row)))
}

function addRow(): void {
  updateRows([...rows.value, { kind: 'paragraph', text: '' }])
}

function removeRow(index: number): void {
  updateRows(rows.value.filter((_, rowIndex) => rowIndex !== index))
}
</script>

<template>
  <div class="cms-rich-text-edit">
    <p v-if="rows.length === 0" class="cms-rich-text-edit__empty">
      还没有内容，添加一个段落开始编辑。
    </p>

    <div v-for="(row, index) in rows" :key="index" class="cms-rich-text-edit__row">
      <label class="cms-rich-text-edit__kind">
        <span>类型</span>
        <select :value="row.kind" :aria-label="`第 ${index + 1} 段类型`" @change="updateKind(index, $event)">
          <option v-for="option in KIND_OPTIONS" :key="option.value" :value="option.value">
            {{ option.label }}
          </option>
        </select>
      </label>
      <label class="cms-rich-text-edit__text">
        <span>内容</span>
        <textarea
          :value="row.text"
          rows="2"
          :aria-label="`第 ${index + 1} 段内容`"
          @input="updateText(index, $event)"
        ></textarea>
      </label>
      <button type="button" class="cms-rich-text-edit__remove" @click="removeRow(index)">
        删除
      </button>
    </div>

    <button type="button" class="cms-rich-text-edit__add" @click="addRow">添加段落</button>
  </div>
</template>

<style scoped>
.cms-rich-text-edit {
  display: grid;
  gap: var(--cms-space-3);
}

.cms-rich-text-edit__row {
  display: grid;
  grid-template-columns: 120px minmax(0, 1fr) auto;
  gap: var(--cms-space-2);
  align-items: end;
}

.cms-rich-text-edit__kind,
.cms-rich-text-edit__text {
  display: grid;
  gap: var(--cms-space-1);
  font-size: var(--cms-font-size-sm);
}

.cms-rich-text-edit select,
.cms-rich-text-edit textarea {
  width: 100%;
  padding: var(--cms-space-2);
  border: 1px solid var(--cms-color-border);
  border-radius: var(--cms-radius-sm);
  font: inherit;
}

.cms-rich-text-edit__add,
.cms-rich-text-edit__remove {
  padding: var(--cms-space-2) var(--cms-space-3);
  border: 1px solid var(--cms-color-border);
  border-radius: var(--cms-radius-sm);
  background: var(--cms-color-surface);
  font: inherit;
  cursor: pointer;
}

.cms-rich-text-edit__add {
  justify-self: start;
  color: var(--cms-color-primary);
}

.cms-rich-text-edit__remove {
  color: var(--cms-color-danger);
}

.cms-rich-text-edit__empty {
  margin: 0;
  color: var(--cms-color-text-muted);
  font-size: var(--cms-font-size-sm);
}

@media (max-width: 600px) {
  .cms-rich-text-edit__row {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>

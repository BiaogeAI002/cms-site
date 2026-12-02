<script setup lang="ts">
import { ref } from 'vue'
import {
  RICH_TEXT_FRAGMENT_LABELS,
  type RichTextFragment,
  type RichTextHeadingLevel,
} from '../content/article'

const fragments = defineModel<RichTextFragment[]>('fragments', { required: true })
const addKind = ref<RichTextFragment['kind']>('paragraph')

function fragmentLabel(fragment: RichTextFragment): string {
  return RICH_TEXT_FRAGMENT_LABELS[fragment.kind]
}

function fragmentLevel(fragment: RichTextFragment): RichTextHeadingLevel {
  return fragment.kind === 'heading' ? fragment.level : 2
}

function createFragment(kind: RichTextFragment['kind']): RichTextFragment {
  if (kind === 'heading') return { kind, level: 2, text: '' }
  return { kind, text: '' }
}

function addFragment(): void {
  fragments.value = [...fragments.value, createFragment(addKind.value)]
}

function updateFragmentText(index: number, event: Event): void {
  const target = event.target
  if (!(target instanceof HTMLTextAreaElement)) return
  fragments.value = fragments.value.map((fragment, fragmentIndex) =>
    fragmentIndex === index ? { ...fragment, text: target.value } : fragment,
  )
}

function updateHeadingLevel(index: number, event: Event): void {
  const target = event.target
  if (!(target instanceof HTMLSelectElement)) return
  const level = Number(target.value)
  if (level !== 2 && level !== 3 && level !== 4) return
  fragments.value = fragments.value.map((fragment, fragmentIndex) =>
    fragmentIndex === index && fragment.kind === 'heading' ? { ...fragment, level } : fragment,
  )
}

function moveFragment(index: number, offset: number): void {
  const nextIndex = index + offset
  if (nextIndex < 0 || nextIndex >= fragments.value.length) return
  const next = [...fragments.value]
  const [fragment] = next.splice(index, 1)
  if (!fragment) return
  next.splice(nextIndex, 0, fragment)
  fragments.value = next
}

function removeFragment(index: number): void {
  fragments.value = fragments.value.filter((_, fragmentIndex) => fragmentIndex !== index)
}
</script>

<template>
  <ol class="fragment-editor" data-testid="fragment-list">
    <li
      v-for="(fragment, index) in fragments"
      :key="index"
      class="fragment-editor__item"
      data-testid="fragment-item"
    >
      <div class="fragment-editor__head">
        <span>{{ index + 1 }} · {{ fragmentLabel(fragment) }}</span>
        <select
          v-if="fragment.kind === 'heading'"
          :value="fragmentLevel(fragment)"
          aria-label="小标题级别"
          data-testid="fragment-level"
          @change="updateHeadingLevel(index, $event)"
        >
          <option :value="2">H2</option>
          <option :value="3">H3</option>
          <option :value="4">H4</option>
        </select>
        <div class="fragment-editor__actions">
          <button
            type="button"
            :disabled="index === 0"
            aria-label="上移片段"
            data-testid="fragment-up"
            @click="moveFragment(index, -1)"
          >
            ↑
          </button>
          <button
            type="button"
            :disabled="index === fragments.length - 1"
            aria-label="下移片段"
            data-testid="fragment-down"
            @click="moveFragment(index, 1)"
          >
            ↓
          </button>
          <button
            type="button"
            aria-label="删除片段"
            data-testid="fragment-remove"
            @click="removeFragment(index)"
          >
            删除
          </button>
        </div>
      </div>
      <textarea
        :value="fragment.text"
        rows="3"
        data-testid="fragment-text"
        @input="updateFragmentText(index, $event)"
      ></textarea>
    </li>
  </ol>
  <p v-if="fragments.length === 0" class="fragment-editor__hint" data-testid="fragment-empty">
    正文还没有片段。
  </p>
  <div class="fragment-editor__add">
    <select v-model="addKind" aria-label="新增片段类型" data-testid="fragment-kind">
      <option value="paragraph">段落</option>
      <option value="heading">小标题</option>
      <option value="list_item">列表项</option>
      <option value="quote">引用</option>
    </select>
    <button type="button" data-testid="add-fragment" @click="addFragment">添加片段</button>
  </div>
</template>

<style scoped>
.fragment-editor {
  display: grid;
  gap: var(--cms-space-2);
  margin: 0;
  padding: 0;
  list-style: none;
}

.fragment-editor__item {
  display: grid;
  gap: var(--cms-space-2);
  padding: var(--cms-space-2);
  border: 1px solid var(--cms-color-border);
  border-radius: var(--cms-radius-sm);
}

.fragment-editor__head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--cms-space-2);
  font-size: var(--cms-font-size-sm);
  font-weight: 600;
}

.fragment-editor__head select {
  width: auto;
  padding: var(--cms-space-1);
  border: 1px solid var(--cms-color-border);
  border-radius: var(--cms-radius-sm);
  font: inherit;
}

.fragment-editor__actions {
  display: flex;
  gap: var(--cms-space-1);
}

.fragment-editor__actions button,
.fragment-editor__add button {
  padding: 2px var(--cms-space-2);
  border: 1px solid var(--cms-color-border);
  border-radius: var(--cms-radius-sm);
  background: var(--cms-color-surface);
  font: inherit;
  font-size: var(--cms-font-size-sm);
  cursor: pointer;
}

.fragment-editor__actions button:disabled {
  cursor: not-allowed;
  opacity: 0.4;
}

.fragment-editor textarea {
  width: 100%;
  padding: var(--cms-space-2);
  border: 1px solid var(--cms-color-border);
  border-radius: var(--cms-radius-sm);
  font: inherit;
  resize: vertical;
}

.fragment-editor__add {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--cms-space-2);
}

.fragment-editor__add select {
  width: auto;
  padding: var(--cms-space-2);
  border: 1px solid var(--cms-color-border);
  border-radius: var(--cms-radius-sm);
  font: inherit;
}

.fragment-editor__add button {
  color: var(--cms-color-primary);
}

.fragment-editor__hint {
  margin: 0;
  color: var(--cms-color-text-muted);
  font-size: var(--cms-font-size-sm);
}
</style>

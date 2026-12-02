<script setup lang="ts">
import { computed } from 'vue'
import { isRecord } from '../guards'

type FieldKind = 'text' | 'textarea' | 'number' | 'checkbox' | 'select'

interface SelectOption {
  value: string
  label: string
}

interface FormField {
  key: string
  label: string
  description: string
  required: boolean
  kind: FieldKind
  options: SelectOption[]
  value: string | number | boolean
}

const props = withDefaults(
  defineProps<{
    schema: Readonly<Record<string, unknown>>
    modelValue: Readonly<Record<string, unknown>>
    idPrefix?: string
  }>(),
  { idPrefix: 'cms-field' },
)

const emit = defineEmits<{ 'update:modelValue': [value: Record<string, unknown>] }>()

const properties = computed<Record<string, unknown>>(() =>
  isRecord(props.schema.properties) ? props.schema.properties : {},
)

const requiredKeys = computed<readonly string[]>(() =>
  Array.isArray(props.schema.required)
    ? props.schema.required.filter((key): key is string => typeof key === 'string')
    : [],
)

/**
 * 只把字符串、数字、布尔和枚举生成为表单控件；
 * 数组/对象等复杂结构交给区块自己的 Edit 组件，避免生成无法维护的通用表单。
 */
const fields = computed<FormField[]>(() =>
  Object.entries(properties.value).flatMap(([key, rawSchema]): FormField[] => {
    if (!isRecord(rawSchema)) return []

    const type = typeof rawSchema.type === 'string' ? rawSchema.type : undefined
    if (!type) return []
    const kind = resolveKind(rawSchema, type)
    if (!kind) return []

    const rawValue = props.modelValue[key]
    return [
      {
        key,
        label: typeof rawSchema.title === 'string' ? rawSchema.title : key,
        description: typeof rawSchema.description === 'string' ? rawSchema.description : '',
        required: requiredKeys.value.includes(key),
        kind,
        options: readOptions(rawSchema.enum),
        value: readFieldValue(kind, rawValue),
      },
    ]
  }),
)

function resolveKind(rawSchema: Record<string, unknown>, type: string): FieldKind | undefined {
  if (Array.isArray(rawSchema.enum)) return 'select'
  if (type === 'boolean') return 'checkbox'
  if (type === 'number' || type === 'integer') return 'number'
  if (type === 'string' && rawSchema.format === 'textarea') return 'textarea'
  if (type === 'string') return 'text'
  return undefined
}

function readOptions(rawEnum: unknown): SelectOption[] {
  if (!Array.isArray(rawEnum)) return []
  return rawEnum
    .filter((item): item is string => typeof item === 'string')
    .map((item) => ({ value: item, label: item }))
}

function readFieldValue(kind: FieldKind, rawValue: unknown): string | number | boolean {
  if (kind === 'checkbox') return rawValue === true
  if (kind === 'number') return typeof rawValue === 'number' ? rawValue : ''
  return typeof rawValue === 'string' ? rawValue : ''
}

function displayValue(field: FormField): string | number {
  return typeof field.value === 'boolean' ? '' : field.value
}

function fieldId(key: string): string {
  return `${props.idPrefix}-${key}`
}

function updateField(key: string, value: unknown): void {
  const next = { ...props.modelValue }
  if (value === undefined || value === '') {
    delete next[key]
  } else {
    next[key] = value
  }
  emit('update:modelValue', next)
}

function onText(key: string, event: Event): void {
  updateField(key, readStringValue(event))
}

function onSelect(key: string, event: Event): void {
  updateField(key, readStringValue(event))
}

function onCheckbox(key: string, event: Event): void {
  const target = event.target
  updateField(key, target instanceof HTMLInputElement ? target.checked : false)
}

function onNumber(key: string, event: Event): void {
  const raw = readStringValue(event).trim()
  if (raw.length === 0) {
    updateField(key, undefined)
    return
  }
  const value = Number(raw)
  updateField(key, Number.isFinite(value) ? value : undefined)
}

function readStringValue(event: Event): string {
  const target = event.target
  if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement) {
    return target.value
  }
  return ''
}
</script>

<template>
  <div class="cms-schema-form">
    <p v-if="fields.length === 0" class="cms-schema-form__empty">
      该区块没有可由 schema 自动生成的简单字段。
    </p>

    <div v-for="field in fields" :key="field.key" class="cms-schema-form__field">
      <label class="cms-schema-form__label" :for="fieldId(field.key)">
        {{ field.label }}
        <span v-if="field.required" class="cms-schema-form__required" aria-hidden="true">*</span>
      </label>
      <p v-if="field.description" class="cms-schema-form__hint">{{ field.description }}</p>

      <select
        v-if="field.kind === 'select'"
        :id="fieldId(field.key)"
        class="cms-schema-form__control"
        :value="displayValue(field)"
        @change="onSelect(field.key, $event)"
      >
        <option value="">请选择</option>
        <option v-for="option in field.options" :key="option.value" :value="option.value">
          {{ option.label }}
        </option>
      </select>

      <textarea
        v-else-if="field.kind === 'textarea'"
        :id="fieldId(field.key)"
        class="cms-schema-form__control"
        :value="displayValue(field)"
        rows="4"
        @input="onText(field.key, $event)"
      ></textarea>

      <input
        v-else-if="field.kind === 'checkbox'"
        :id="fieldId(field.key)"
        class="cms-schema-form__checkbox"
        type="checkbox"
        :checked="field.value === true"
        @change="onCheckbox(field.key, $event)"
      />

      <input
        v-else-if="field.kind === 'number'"
        :id="fieldId(field.key)"
        class="cms-schema-form__control"
        type="number"
        :value="displayValue(field)"
        @input="onNumber(field.key, $event)"
      />

      <input
        v-else
        :id="fieldId(field.key)"
        class="cms-schema-form__control"
        type="text"
        :value="displayValue(field)"
        @input="onText(field.key, $event)"
      />
    </div>
  </div>
</template>

<style scoped>
.cms-schema-form {
  display: grid;
  gap: var(--cms-space-3);
}

.cms-schema-form__field {
  display: grid;
  gap: var(--cms-space-1);
}

.cms-schema-form__label {
  font-size: var(--cms-font-size-sm);
  font-weight: 600;
}

.cms-schema-form__required {
  color: var(--cms-color-danger);
}

.cms-schema-form__hint,
.cms-schema-form__empty {
  margin: 0;
  color: var(--cms-color-text-muted);
  font-size: var(--cms-font-size-sm);
}

.cms-schema-form__control {
  width: 100%;
  padding: var(--cms-space-2);
  border: 1px solid var(--cms-color-border);
  border-radius: var(--cms-radius-sm);
  font: inherit;
}

.cms-schema-form__control:focus-visible {
  border-color: var(--cms-color-focus);
  outline: 2px solid var(--cms-color-focus);
  outline-offset: 1px;
}
</style>

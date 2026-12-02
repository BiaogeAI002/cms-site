import { defineComponent, h, type Component } from 'vue'
import type { BlockDefinition, BlockSchema } from '../types'

/**
 * 测试替身：真实区块的配置 schema 各不相同，注册表/渲染器测试只需要可控的 View/Edit。
 */
export const StubView: Component = defineComponent({
  props: {
    block: { type: Object, required: true },
    config: { type: Object, required: true },
    data: { type: Object, default: undefined },
  },
  setup(props, { slots }) {
    return () =>
      h('div', { class: 'stub-view' }, [
        typeof props.config.title === 'string' ? props.config.title : 'stub',
        slots.default?.(),
      ])
  },
})

export const StubEdit: Component = defineComponent({
  props: {
    block: { type: Object, required: true },
    schema: { type: Object, required: true },
    config: { type: Object, required: true },
    data: { type: Object, default: undefined },
  },
  emits: ['update:config'],
  setup(_props, { emit }) {
    return () =>
      h(
        'button',
        { class: 'stub-edit', onClick: () => emit('update:config', { title: 'changed' }) },
        'edit',
      )
  },
})

export function makeSchema(overrides: Partial<BlockSchema> = {}): BlockSchema {
  return {
    type: 'hero_banner',
    schema_version: '1.0',
    title: '首屏横幅',
    description: '',
    category: 'layout',
    config_schema: { type: 'object' },
    slots: [],
    dataRequirement: null,
    deprecated: false,
    ...overrides,
  }
}

export function makeDefinition(overrides: Partial<BlockDefinition> = {}): BlockDefinition {
  const type = overrides.type ?? 'hero_banner'
  const version = overrides.version ?? '1.0'
  const schema = overrides.schema ?? makeSchema({ type, schema_version: version })

  return {
    type,
    version,
    defaults: { title: '标题' },
    dataRequirement: null,
    schema,
    view: StubView,
    edit: StubEdit,
    ...overrides,
  }
}

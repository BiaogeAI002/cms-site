<script setup lang="ts">
import { computed } from 'vue'
import { defaultBlockDefinitions } from '../default-definitions'
import type { BlockDefinitionRegistry } from '../definition-registry'
import { isRecord } from '../guards'
import type {
  BlockDefinition,
  BlockFallbackReason,
  BlockNode,
  BlockRenderMode,
  BlockSlotSchema,
} from '../types'
import UnknownBlock from './UnknownBlock.vue'

interface SlotEntry {
  schema: BlockSlotSchema
  blocks: BlockNode[]
}

const props = withDefaults(
  defineProps<{
    block: BlockNode
    definitions?: BlockDefinitionRegistry
    data?: Readonly<Record<string, unknown>>
    depth?: number
    maxDepth?: number
    mode?: BlockRenderMode
  }>(),
  {
    definitions: () => defaultBlockDefinitions,
    data: () => ({}),
    depth: 0,
    maxDepth: 5,
    mode: 'site',
  },
)

/**
 * 先查 type@version 定义。超过服务端允许的嵌套深度（5 层）时停止递归，
 * 避免损坏数据导致无限渲染；未知类型交给 UnknownBlock 按端降级。
 */
const definition = computed<BlockDefinition | undefined>(() => {
  if (props.depth > props.maxDepth) return undefined
  if (typeof props.block.type !== 'string' || typeof props.block.schema_version !== 'string') {
    return undefined
  }
  return props.definitions.get(props.block.type, props.block.schema_version)
})

const fallbackReason = computed<BlockFallbackReason>(() => {
  if (props.depth > props.maxDepth) return 'depth-exceeded'
  if (typeof props.block.type !== 'string' || typeof props.block.schema_version !== 'string') {
    return 'invalid-block'
  }
  return 'unknown-type'
})

const config = computed<Record<string, unknown>>(() =>
  isRecord(props.block.config) ? props.block.config : {},
)

// 取数结果按区块 id 注入；没有 id 的损坏数据不会拿到其他区块的数据。
const blockData = computed(() => {
  const blockId = props.block.id
  if (typeof blockId !== 'string' || blockId.length === 0) return undefined
  return props.data[blockId]
})

// 只渲染 schema 声明过的槽位；槽位数据损坏时按空槽处理，不影响同级区块。
const slotEntries = computed<SlotEntry[]>(() => {
  const schema = definition.value?.schema
  const slots = props.block.slots
  if (!schema || !isRecord(slots)) return []

  return schema.slots
    .map((slotSchema) => ({
      schema: slotSchema,
      blocks: readChildBlocks(slots[slotSchema.name]),
    }))
    .filter((entry) => entry.blocks.length > 0)
})

function readChildBlocks(value: unknown): BlockNode[] {
  if (!Array.isArray(value)) return []
  return value.filter((item): item is BlockNode => isRecord(item))
}
</script>

<template>
  <component
    :is="definition.view"
    v-if="definition"
    :block="block"
    :config="config"
    :data="blockData"
  >
    <div
      v-for="entry in slotEntries"
      :key="entry.schema.name"
      class="cms-block-slot"
      :data-slot="entry.schema.name"
    >
      <BlockRenderer
        v-for="(child, index) in entry.blocks"
        :key="child.id ?? `${entry.schema.name}-${index}`"
        :block="child"
        :definitions="definitions"
        :data="data"
        :depth="depth + 1"
        :max-depth="maxDepth"
        :mode="mode"
      />
    </div>
  </component>
  <UnknownBlock v-else :block="block" :reason="fallbackReason" :mode="mode" />
</template>

<style scoped>
.cms-block-slot {
  display: grid;
  gap: var(--cms-space-3, 0.75rem);
  margin-top: var(--cms-space-3, 0.75rem);
}
</style>

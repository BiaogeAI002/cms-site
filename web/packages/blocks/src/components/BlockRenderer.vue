<script setup lang="ts">
import { computed } from 'vue'
import { defaultBlockRegistry } from '../default-registry'
import { isRecord } from '../guards'
import type { BlockRegistry } from '../registry'
import type { BlockNode, BlockSchema, BlockSlotSchema } from '../types'
import BlockView from './BlockView.vue'
import UnknownBlock from './UnknownBlock.vue'

interface SlotEntry {
  schema: BlockSlotSchema
  blocks: BlockNode[]
}

const props = withDefaults(
  defineProps<{
    block: BlockNode
    registry?: BlockRegistry
    depth?: number
    maxDepth?: number
  }>(),
  {
    registry: () => defaultBlockRegistry,
    depth: 0,
    maxDepth: 5,
  },
)

/**
 * 先查注册表得到 type@version 对应的 schema。
 * 超过最大嵌套深度（服务端限制 5 层）时停止递归，避免损坏数据导致无限渲染。
 */
const renderableSchema = computed<BlockSchema | undefined>(() => {
  if (props.depth > props.maxDepth) return undefined

  const type = props.block.type
  const version = props.block.schema_version
  if (typeof type !== 'string' || typeof version !== 'string') return undefined
  return props.registry.get(type, version)
})

const fallbackReason = computed<'unknown-type' | 'depth-exceeded'>(() =>
  props.depth > props.maxDepth ? 'depth-exceeded' : 'unknown-type',
)

// 只渲染 schema 声明过的槽位；槽位内数据损坏时按空槽处理，不影响同级区块。
const slotEntries = computed<SlotEntry[]>(() => {
  const schema = renderableSchema.value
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
  <BlockView v-if="renderableSchema" :block="block" :schema="renderableSchema">
    <template v-if="slotEntries.length > 0">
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
          :registry="registry"
          :depth="depth + 1"
          :max-depth="maxDepth"
        />
      </div>
    </template>
  </BlockView>
  <UnknownBlock v-else :block="block" :reason="fallbackReason" />
</template>

<style scoped>
.cms-block-slot {
  display: grid;
  gap: var(--cms-space-3, 0.75rem);
  margin-top: var(--cms-space-3, 0.75rem);
}
</style>

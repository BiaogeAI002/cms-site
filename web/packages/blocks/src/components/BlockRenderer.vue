<script setup lang="ts">
import { computed, watch } from 'vue'
import { defaultBlockDefinitions } from '../default-definitions'
import { consoleBlockDegradationReporter } from '../degradation-reporter'
import type { BlockDefinitionRegistry } from '../definition-registry'
import { isRecord } from '../guards'
import type {
  BlockDefinition,
  BlockDegradationEvent,
  BlockDegradationReporter,
  BlockFallbackReason,
  BlockMediaResolver,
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
    /** 父槽位声明的 allowed_types；渲染层据此拒绝放错类型的子区块。 */
    allowedTypes?: readonly string[] | null
    /** 当前区块所在槽位名，仅用于降级上报。 */
    slotName?: string
    degradationReporter?: BlockDegradationReporter
    mediaResolver?: BlockMediaResolver
  }>(),
  {
    definitions: () => defaultBlockDefinitions,
    data: () => ({}),
    depth: 0,
    maxDepth: 5,
    mode: 'site',
    slotName: undefined,
    degradationReporter: () => consoleBlockDegradationReporter,
    mediaResolver: undefined,
  },
)

/**
 * 先查 type@version 定义。超过服务端允许的嵌套深度（5 层）时停止递归，
 * 避免损坏数据导致无限渲染；未知类型交给 UnknownBlock 按端降级。
 */
const typeAllowed = computed(() => {
  const allowed = props.allowedTypes
  if (!allowed || allowed.length === 0) return true
  return typeof props.block.type === 'string' && allowed.includes(props.block.type)
})

const definition = computed<BlockDefinition | undefined>(() => {
  if (props.depth > props.maxDepth) return undefined
  if (!typeAllowed.value) return undefined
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
  if (!typeAllowed.value) return 'disallowed-type'
  return 'unknown-type'
})

// 降级事件在 SSR 与客户端都会上报，便于监控采集未知/越权/超深区块（AC-033）。
// 正常区块不产生事件；上报器可注入替换为 metrics 实现。
const degradation = computed<BlockDegradationEvent | null>(() => {
  if (definition.value) return null
  return {
    reason: fallbackReason.value,
    mode: props.mode,
    blockId: typeof props.block.id === 'string' ? props.block.id : undefined,
    type: typeof props.block.type === 'string' ? props.block.type : undefined,
    version: typeof props.block.schema_version === 'string' ? props.block.schema_version : undefined,
    slot: props.slotName,
  }
})

watch(
  degradation,
  (event) => {
    if (event) props.degradationReporter.report(event)
  },
  { immediate: true },
)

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
    :mode="mode"
    :media-resolver="mediaResolver"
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
        :allowed-types="entry.schema.allowed_types"
        :slot-name="entry.schema.name"
        :degradation-reporter="degradationReporter"
        :media-resolver="mediaResolver"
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

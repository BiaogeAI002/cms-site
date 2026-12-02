<script setup lang="ts">
import {
  BlockRenderer,
  defaultBlockDefinitions,
  type BlockDataMap,
  type BlockDegradationReporter,
  type BlockInstance,
  type BlockMediaResolver,
} from '@cms/blocks'

withDefaults(
  defineProps<{
    blocks?: readonly BlockInstance[]
    data?: BlockDataMap
    mediaResolver?: BlockMediaResolver
    degradationReporter?: BlockDegradationReporter
  }>(),
  {
    blocks: () => [],
    data: () => ({}),
    mediaResolver: undefined,
    degradationReporter: undefined,
  },
)
</script>

<template>
  <div class="site-shell">
    <BlockRenderer
      v-for="block in blocks"
      :key="block.id"
      :block="block"
      :definitions="defaultBlockDefinitions"
      :data="data"
      :media-resolver="mediaResolver"
      :degradation-reporter="degradationReporter"
      mode="site"
    />
    <p v-if="blocks.length === 0" class="site-empty">
      页面还没有区块；等待发布快照提供页面数据。
    </p>
  </div>
</template>

<style scoped>
.site-shell {
  display: flex;
  min-height: 100vh;
  flex-direction: column;
  background: var(--cms-color-surface);
  color: var(--cms-color-text);
}

.site-empty {
  margin: auto;
  padding: var(--cms-space-6);
  color: var(--cms-color-text-muted);
  font-family: var(--cms-font-family);
  text-align: center;
}
</style>

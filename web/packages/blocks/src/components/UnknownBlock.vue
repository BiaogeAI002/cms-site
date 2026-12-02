<script setup lang="ts">
import { computed } from 'vue'
import type { BlockFallbackReason, BlockNode, BlockRenderMode } from '../types'

const props = withDefaults(
  defineProps<{
    block?: BlockNode
    reason?: BlockFallbackReason
    mode?: BlockRenderMode
  }>(),
  {
    block: undefined,
    reason: 'unknown-type',
    mode: 'site',
  },
)

const label = computed(() => {
  const type =
    typeof props.block?.type === 'string' && props.block.type.length > 0
      ? props.block.type
      : 'unknown'
  const version =
    typeof props.block?.schema_version === 'string' && props.block.schema_version.length > 0
      ? props.block.schema_version
      : 'unknown'
  return `${type}@${version}`
})

const hint = computed(() => {
  if (props.reason === 'depth-exceeded') {
    return '区块嵌套超过允许深度，已停止继续渲染，其余内容不受影响。'
  }
  if (props.reason === 'invalid-block') {
    return '区块缺少 type 或 schema_version，无法识别组件；其余内容继续渲染。'
  }
  if (props.reason === 'disallowed-type') {
    return '该区块类型不在父槽位允许范围内，已按安全占位处理；其余内容继续渲染。'
  }
  return '该区块未在当前前端注册表中登记，已按安全占位处理；可升级前端或移除该区块。'
})
</script>

<template>
  <!-- 管理端需要可见占位，方便编辑者定位并移除/升级未知区块。 -->
  <section
    v-if="mode === 'admin'"
    class="cms-unknown-block"
    role="note"
    data-testid="unknown-block"
    :data-cms-degraded-block="label"
    :data-cms-degraded-reason="reason"
  >
    <p class="cms-unknown-block__title">未知区块（{{ label }}）</p>
    <p class="cms-unknown-block__hint">{{ hint }}</p>
  </section>

  <!-- 公开站点不把内部错误文案暴露给访客，但保留机器可识别的降级标记。 -->
  <span
    v-else
    class="cms-degraded-block"
    data-testid="degraded-block"
    :data-cms-degraded-block="label"
    :data-cms-degraded-reason="reason"
    aria-hidden="true"
    hidden
  ></span>
</template>

<style scoped>
.cms-unknown-block {
  margin: var(--cms-space-4, 1rem) 0;
  padding: var(--cms-space-4, 1rem);
  border: 1px dashed var(--cms-color-danger, #b42318);
  border-radius: var(--cms-radius-sm, 6px);
  background: var(--cms-color-bg, #f4f6f9);
  color: var(--cms-color-text-muted, #5f6b7a);
  font-family: var(--cms-font-family, sans-serif);
}

.cms-unknown-block__title {
  margin: 0 0 var(--cms-space-2, 0.5rem);
  color: var(--cms-color-danger, #b42318);
  font-size: var(--cms-font-size-md, 1rem);
  font-weight: 600;
}

.cms-unknown-block__hint {
  margin: 0;
  font-size: var(--cms-font-size-sm, 0.875rem);
  line-height: var(--cms-line-height, 1.6);
}
</style>

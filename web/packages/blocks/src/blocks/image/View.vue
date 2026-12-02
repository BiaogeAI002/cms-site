<script setup lang="ts">
import { computed } from 'vue'
import { safeHref, safeImageSrc } from '../../safe-url'
import type { BlockViewProps } from '../../types'

const props = defineProps<BlockViewProps>()

const src = computed(() => safeImageSrc(props.config.src))
const alt = computed(() => readString('alt'))
const caption = computed(() => readString('caption'))
const href = computed(() => safeHref(props.config.href))

function readString(key: string): string {
  const value = props.config[key]
  return typeof value === 'string' ? value.trim() : ''
}
</script>

<template>
  <figure
    class="cms-image"
    :data-block-type="block.type"
    :data-block-version="block.schema_version"
  >
    <a v-if="src && href" :href="href">
      <img class="cms-image__asset" :src="src" :alt="alt" loading="lazy" />
    </a>
    <img v-else-if="src" class="cms-image__asset" :src="src" :alt="alt" loading="lazy" />
    <div v-else class="cms-image__missing" role="img" :aria-label="alt || '图片不可用'">
      图片地址无效或缺失
    </div>
    <figcaption v-if="caption" class="cms-image__caption">{{ caption }}</figcaption>
  </figure>
</template>

<style scoped>
.cms-image {
  max-width: 900px;
  margin: 0 auto;
  padding: var(--cms-space-4);
  font-family: var(--cms-font-family);
}

.cms-image__asset {
  display: block;
  width: 100%;
  max-height: 480px;
  border-radius: var(--cms-radius-md);
  object-fit: cover;
}

.cms-image__missing {
  display: grid;
  min-height: 160px;
  place-items: center;
  border: 1px dashed var(--cms-color-border);
  border-radius: var(--cms-radius-md);
  background: var(--cms-color-bg);
  color: var(--cms-color-text-muted);
  font-size: var(--cms-font-size-sm);
}

.cms-image__caption {
  margin-top: var(--cms-space-2);
  color: var(--cms-color-text-muted);
  font-size: var(--cms-font-size-sm);
  text-align: center;
}
</style>

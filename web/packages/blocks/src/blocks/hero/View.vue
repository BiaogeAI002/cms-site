<script setup lang="ts">
import { computed } from 'vue'
import { safeHref, safeImageSrc } from '../../safe-url'
import type { BlockViewProps } from '../../types'

const props = defineProps<BlockViewProps>()

const title = computed(() => readString('title') || '未命名首屏')
const subtitle = computed(() => readString('subtitle'))
const ctaLabel = computed(() => readString('cta_label'))
const ctaHref = computed(() => safeHref(props.config.cta_href))
const directImageUrl = computed(() => safeImageSrc(props.config.image_url))
const legacyMediaId = computed(() => readString('image_media_id'))
// hero_banner@1.0 只保存 image_media_id；通过可注入的媒体解析器还原为图片地址。
const resolvedMediaUrl = computed(() =>
  legacyMediaId.value
    ? safeImageSrc(props.mediaResolver?.resolveImageUrl(legacyMediaId.value))
    : undefined,
)
const imageUrl = computed(() => directImageUrl.value ?? resolvedMediaUrl.value)
const unresolvedMediaId = computed(() =>
  legacyMediaId.value && !imageUrl.value ? legacyMediaId.value : '',
)
const imageAlt = computed(() => readString('image_alt'))
const align = computed(() => (props.config.align === 'center' ? 'center' : 'left'))

function readString(key: string): string {
  const value = props.config[key]
  return typeof value === 'string' ? value.trim() : ''
}
</script>

<template>
  <section
    class="cms-hero"
    :class="`cms-hero--${align}`"
    :data-block-type="block.type"
    :data-block-version="block.schema_version"
  >
    <div class="cms-hero__inner">
      <img v-if="imageUrl" class="cms-hero__image" :src="imageUrl" :alt="imageAlt" />
      <div
        v-else-if="unresolvedMediaId"
        class="cms-hero__media-missing"
        role="img"
        :aria-label="imageAlt || '图片暂不可用'"
        :data-cms-media-unresolved="unresolvedMediaId"
      >
        图片媒体暂不可用
      </div>
      <p class="cms-hero__eyebrow">区块主页</p>
      <h1 class="cms-hero__title">{{ title }}</h1>
      <p v-if="subtitle" class="cms-hero__subtitle">{{ subtitle }}</p>
      <a v-if="ctaLabel && ctaHref" class="cms-hero__cta" :href="ctaHref">{{ ctaLabel }}</a>
      <slot />
    </div>
  </section>
</template>

<style scoped>
.cms-hero {
  padding: var(--cms-space-6) var(--cms-space-4);
  background: var(--cms-color-bg);
  color: var(--cms-color-text);
  font-family: var(--cms-font-family);
}

.cms-hero__inner {
  display: flex;
  max-width: 1080px;
  margin: 0 auto;
  flex-direction: column;
  align-items: flex-start;
  gap: var(--cms-space-3);
}

.cms-hero--center .cms-hero__inner {
  align-items: center;
  text-align: center;
}

.cms-hero__image {
  width: 100%;
  max-height: 360px;
  border-radius: var(--cms-radius-md);
  object-fit: cover;
}

.cms-hero__media-missing {
  display: grid;
  width: 100%;
  min-height: 160px;
  place-items: center;
  border: 1px dashed var(--cms-color-border);
  border-radius: var(--cms-radius-md);
  background: var(--cms-color-surface);
  color: var(--cms-color-text-muted);
  font-size: var(--cms-font-size-sm);
}

.cms-hero__eyebrow {
  margin: 0;
  color: var(--cms-color-primary);
  font-size: var(--cms-font-size-sm);
  font-weight: 600;
  letter-spacing: 0.08em;
  text-transform: uppercase;
}

.cms-hero__title {
  margin: 0;
  max-width: 44rem;
  font-size: clamp(1.75rem, 4vw, 3rem);
  line-height: 1.2;
}

.cms-hero__subtitle {
  margin: 0;
  max-width: 42rem;
  color: var(--cms-color-text-muted);
  font-size: var(--cms-font-size-lg);
}

.cms-hero__cta {
  display: inline-block;
  padding: var(--cms-space-2) var(--cms-space-5);
  border-radius: var(--cms-radius-full);
  background: var(--cms-color-primary);
  color: var(--cms-color-primary-contrast);
  font-weight: 600;
  text-decoration: none;
}

.cms-hero__cta:hover {
  background: var(--cms-color-primary-hover);
}
</style>

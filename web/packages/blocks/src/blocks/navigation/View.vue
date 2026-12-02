<script setup lang="ts">
import { computed } from 'vue'
import { isRecord } from '../../guards'
import { safeHref } from '../../safe-url'
import type { BlockViewProps, LinkItem } from '../../types'

const props = defineProps<BlockViewProps>()

const brand = computed(() => readString('brand') || '站点名称')
const ariaLabel = computed(() => readString('aria_label') || '主导航')
const links = computed<LinkItem[]>(() => {
  const rawItems = props.config.items
  if (!Array.isArray(rawItems)) return []

  return rawItems.flatMap((item): LinkItem[] => {
    if (!isRecord(item)) return []
    const label = typeof item.label === 'string' ? item.label.trim() : ''
    const href = safeHref(item.href)
    return label && href ? [{ label, href }] : []
  })
})

function readString(key: string): string {
  const value = props.config[key]
  return typeof value === 'string' ? value.trim() : ''
}
</script>

<template>
  <header
    class="cms-navigation"
    :data-block-type="block.type"
    :data-block-version="block.schema_version"
  >
    <a class="cms-navigation__brand" href="/">{{ brand }}</a>
    <nav :aria-label="ariaLabel" class="cms-navigation__nav">
      <a v-for="link in links" :key="`${link.label}-${link.href}`" :href="link.href">
        {{ link.label }}
      </a>
    </nav>
  </header>
</template>

<style scoped>
.cms-navigation {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--cms-space-4);
  width: 100%;
  max-width: 1080px;
  margin: 0 auto;
  padding: var(--cms-space-4);
  font-family: var(--cms-font-family);
}

.cms-navigation__brand {
  color: var(--cms-color-text);
  font-size: var(--cms-font-size-lg);
  font-weight: 700;
  text-decoration: none;
}

.cms-navigation__nav {
  display: flex;
  flex-wrap: wrap;
  gap: var(--cms-space-4);
}

.cms-navigation__nav a {
  color: var(--cms-color-text-muted);
  text-decoration: none;
}

.cms-navigation__nav a:hover {
  color: var(--cms-color-primary);
}

@media (max-width: 600px) {
  .cms-navigation {
    flex-direction: column;
    align-items: flex-start;
  }
}
</style>

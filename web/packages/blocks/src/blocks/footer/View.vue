<script setup lang="ts">
import { computed } from 'vue'
import { isRecord } from '../../guards'
import { safeHref } from '../../safe-url'
import type { BlockViewProps, LinkItem } from '../../types'

const props = defineProps<BlockViewProps>()

const copyright = computed(() => readString('copyright') || '版权所有')
const links = computed<LinkItem[]>(() => {
  const rawLinks = props.config.links
  if (!Array.isArray(rawLinks)) return []

  return rawLinks.flatMap((item): LinkItem[] => {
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
  <footer
    class="cms-footer"
    :data-block-type="block.type"
    :data-block-version="block.schema_version"
  >
    <p class="cms-footer__copyright">{{ copyright }}</p>
    <nav v-if="links.length > 0" class="cms-footer__links" aria-label="页脚导航">
      <a v-for="link in links" :key="`${link.label}-${link.href}`" :href="link.href">
        {{ link.label }}
      </a>
    </nav>
  </footer>
</template>

<style scoped>
.cms-footer {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--cms-space-3);
  width: 100%;
  max-width: 1080px;
  margin: 0 auto;
  padding: var(--cms-space-5) var(--cms-space-4);
  border-top: 1px solid var(--cms-color-border);
  color: var(--cms-color-text-muted);
  font-family: var(--cms-font-family);
  font-size: var(--cms-font-size-sm);
}

.cms-footer__copyright {
  margin: 0;
}

.cms-footer__links {
  display: flex;
  flex-wrap: wrap;
  gap: var(--cms-space-4);
}

.cms-footer__links a {
  color: var(--cms-color-text-muted);
  text-decoration: none;
}

.cms-footer__links a:hover {
  color: var(--cms-color-primary);
}
</style>

<script setup lang="ts">
import { safeHref } from '@cms/blocks'
import type { ArticleSummaryView } from '../data/types'

defineProps<{
  articles: readonly ArticleSummaryView[]
}>()

/** 发布日期按 ISO 字符串截取，不依赖运行环境时区，保证 SSG 与截图稳定。 */
function formatDate(value: string): string {
  return value.slice(0, 10)
}
</script>

<template>
  <ul class="article-list" data-testid="article-list">
    <li v-for="article in articles" :key="article.path" class="article-list__item">
      <a v-if="safeHref(article.path)" class="article-list__title" :href="article.path">
        {{ article.title }}
      </a>
      <span v-else class="article-list__title">{{ article.title }}</span>
      <p v-if="article.summary" class="article-list__summary">{{ article.summary }}</p>
      <time class="article-list__date" :datetime="article.publishedAt">{{ formatDate(article.publishedAt) }}</time>
      <ul v-if="article.tags.length > 0" class="article-list__tags">
        <li v-for="tag in article.tags" :key="tag.slug">{{ tag.name }}</li>
      </ul>
    </li>
  </ul>
  <p v-if="articles.length === 0" class="article-list__empty">暂无文章。</p>
</template>

<style scoped>
.article-list {
  display: grid;
  gap: var(--cms-space-4);
  margin: 0;
  padding: 0;
  list-style: none;
}

.article-list__item {
  padding: var(--cms-space-4);
  border: 1px solid var(--cms-color-border);
  border-radius: var(--cms-radius-md);
  background: var(--cms-color-surface);
}

.article-list__title {
  color: var(--cms-color-text);
  font-size: var(--cms-font-size-lg);
  font-weight: 600;
  text-decoration: none;
}

.article-list__title:hover {
  color: var(--cms-color-primary);
}

.article-list__summary {
  margin: var(--cms-space-2) 0;
  color: var(--cms-color-text-muted);
}

.article-list__date {
  color: var(--cms-color-text-muted);
  font-size: var(--cms-font-size-sm);
}

.article-list__tags {
  display: flex;
  flex-wrap: wrap;
  gap: var(--cms-space-2);
  margin: var(--cms-space-2) 0 0;
  padding: 0;
  color: var(--cms-color-text-muted);
  font-size: var(--cms-font-size-sm);
  list-style: none;
}

.article-list__empty {
  color: var(--cms-color-text-muted);
}
</style>

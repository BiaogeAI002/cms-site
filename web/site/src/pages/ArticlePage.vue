<script setup lang="ts">
import { computed } from 'vue'
import { safeImageSrc } from '@cms/blocks'
import type { ArticleViewData } from '../data/types'
import { SafeRichText } from '../html/SafeRichText'

const props = defineProps<{
  article: ArticleViewData
}>()

const cover = computed(() => safeImageSrc(props.article.coverUrl))

function formatDate(value: string): string {
  return value.slice(0, 10)
}
</script>

<template>
  <main class="site-article" data-page="article">
    <article class="site-article__article">
      <header class="site-article__header">
        <p class="site-article__meta">
          <time :datetime="article.publishedAt">{{ formatDate(article.publishedAt) }}</time>
          <span v-if="article.authorName"> · {{ article.authorName }}</span>
        </p>
        <h1 class="site-article__title">{{ article.title }}</h1>
        <p v-if="article.summary" class="site-article__summary">{{ article.summary }}</p>
        <img v-if="cover" class="site-article__cover" :src="cover" :alt="article.title" />
        <ul v-if="article.tags.length > 0" class="site-article__tags">
          <li v-for="tag in article.tags" :key="tag.slug">{{ tag.name }}</li>
        </ul>
      </header>
      <SafeRichText :html="article.bodyHtml" />
    </article>
  </main>
</template>

<style scoped>
.site-article {
  width: 100%;
  max-width: 820px;
  margin: 0 auto;
  padding: var(--cms-space-6) var(--cms-space-4);
  font-family: var(--cms-font-family);
}

.site-article__meta {
  margin: 0 0 var(--cms-space-2);
  color: var(--cms-color-text-muted);
  font-size: var(--cms-font-size-sm);
}

.site-article__title {
  margin: 0 0 var(--cms-space-3);
  font-size: clamp(1.75rem, 4vw, 2.5rem);
  line-height: 1.25;
}

.site-article__summary {
  margin: 0 0 var(--cms-space-4);
  color: var(--cms-color-text-muted);
  font-size: var(--cms-font-size-lg);
}

.site-article__cover {
  width: 100%;
  max-height: 420px;
  border-radius: var(--cms-radius-md);
  object-fit: cover;
}

.site-article__tags {
  display: flex;
  flex-wrap: wrap;
  gap: var(--cms-space-2);
  margin: var(--cms-space-4) 0 0;
  padding: 0;
  color: var(--cms-color-text-muted);
  font-size: var(--cms-font-size-sm);
  list-style: none;
}
</style>

<script setup lang="ts">
import type { ArticleSummaryView, ChannelView } from '../data/types'
import ArticleList from './ArticleList.vue'

defineProps<{
  channel: ChannelView
  articles: readonly ArticleSummaryView[]
}>()
</script>

<template>
  <main class="site-channel" data-page="channel">
    <header class="site-channel__header">
      <h1 class="site-channel__title">{{ channel.name }}</h1>
      <p v-if="channel.description" class="site-channel__description">{{ channel.description }}</p>
    </header>
    <ArticleList :articles="articles" />
  </main>
</template>

<style scoped>
.site-channel {
  width: 100%;
  max-width: 1080px;
  margin: 0 auto;
  padding: var(--cms-space-6) var(--cms-space-4);
  font-family: var(--cms-font-family);
}

.site-channel__header {
  margin-bottom: var(--cms-space-5);
}

.site-channel__title {
  margin: 0 0 var(--cms-space-2);
  font-size: var(--cms-font-size-xl);
}

.site-channel__description {
  margin: 0;
  color: var(--cms-color-text-muted);
}
</style>

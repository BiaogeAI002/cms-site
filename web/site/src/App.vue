<script setup lang="ts">
import {
  BlockRenderer,
  defaultBlockDefinitions,
  type BlockDegradationReporter,
  type BlockMediaResolver,
} from '@cms/blocks'
import type { PageRenderData } from './pages/page-model'
import ArticlePage from './pages/ArticlePage.vue'
import ChannelPage from './pages/ChannelPage.vue'
import NotFoundPage from './pages/NotFoundPage.vue'

withDefaults(
  defineProps<{
    page: PageRenderData
    mediaResolver?: BlockMediaResolver
    degradationReporter?: BlockDegradationReporter
  }>(),
  {
    mediaResolver: undefined,
    degradationReporter: undefined,
  },
)
</script>

<template>
  <div class="site-shell" :data-page="page.kind">
    <!-- 首页与单页由发布快照的区块树装配；未知区块交给 BlockRenderer 降级占位。 -->
    <template v-if="page.kind === 'home' || page.kind === 'page'">
      <BlockRenderer
        v-for="block in page.blocks"
        :key="block.id"
        :block="block"
        :definitions="defaultBlockDefinitions"
        :data="page.data"
        :media-resolver="mediaResolver"
        :degradation-reporter="degradationReporter"
        mode="site"
      />
      <p v-if="page.blocks.length === 0" class="site-empty">
        页面还没有区块；等待发布快照提供页面数据。
      </p>
    </template>
    <ChannelPage
      v-else-if="page.kind === 'channel' && page.channel"
      :channel="page.channel"
      :articles="page.articles ?? []"
    />
    <ArticlePage v-else-if="page.kind === 'article' && page.article" :article="page.article" />
    <NotFoundPage v-else />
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

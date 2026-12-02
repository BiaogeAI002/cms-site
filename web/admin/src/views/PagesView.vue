<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { RouterLink } from 'vue-router'
import { DEMO_PAGE_ID, createMockPageDocumentRepository } from '../editor/mock-page-repository'
import type { PageDocument } from '../editor/page-document'

const repository = createMockPageDocumentRepository()
const pages = ref<PageDocument[]>([])
const loading = ref(true)

onMounted(async () => {
  const page = await repository.load(DEMO_PAGE_ID)
  pages.value = page ? [page] : []
  loading.value = false
})
</script>

<template>
  <section class="page">
    <header class="page__header">
      <div>
        <h1>页面</h1>
        <p>M2 提供区块编辑与预览；页面列表数据来自本地 mock。</p>
      </div>
    </header>

    <p v-if="loading" class="notice">正在加载页面…</p>
    <p v-else-if="pages.length === 0" class="notice">本地 mock 中没有页面。</p>

    <ul class="page-list">
      <li v-for="page in pages" :key="page.id" class="card">
        <h2>{{ page.title }}</h2>
        <p>
          {{ page.slug }} · revision {{ page.revision }} · {{ page.blocks.length }} 个区块
        </p>
        <RouterLink class="page-list__link" :to="`/pages/${page.id}/edit`">编辑区块</RouterLink>
      </li>
    </ul>

    <p class="notice">
      保存与加载边界位于 admin/src/editor/；M4 接 API-014 页面详情与 API-019 区块保存。
    </p>
  </section>
</template>

<style scoped>
.page-list {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(240px, 1fr));
  gap: var(--cms-space-4);
  margin: 0 0 var(--cms-space-4);
  padding: 0;
  list-style: none;
}

.page-list__link {
  display: inline-block;
  margin-top: var(--cms-space-3);
  font-weight: 600;
  text-decoration: none;
}
</style>

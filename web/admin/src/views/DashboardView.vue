<script setup lang="ts">
import { RouterLink } from 'vue-router'

const placeholders = [
  { title: '内容', text: '页面区块编辑与预览已接入本地 mock；文章与媒体库待后续里程碑。' },
  { title: '发布', text: '发布批次、预览与回滚将在 M3 接入。' },
  { title: '权限', text: '登录、会话与 RBAC 由 M1 后端提供。' },
] as const
</script>

<template>
  <section class="page">
    <header class="page__header">
      <div>
        <h1>概览</h1>
        <p>页面编辑器已可用；保存与加载走本地 mock，M4 接公开 API。</p>
      </div>
      <RouterLink class="dashboard-link" to="/pages">打开页面列表</RouterLink>
    </header>

    <ul class="card-grid">
      <li v-for="item in placeholders" :key="item.title" class="card">
        <h2>{{ item.title }}</h2>
        <p>{{ item.text }}</p>
      </li>
    </ul>
  </section>
</template>

<style scoped>
.dashboard-link {
  display: inline-block;
  padding: var(--cms-space-2) var(--cms-space-4);
  border-radius: var(--cms-radius-sm);
  background: var(--cms-color-primary);
  color: var(--cms-color-primary-contrast);
  font-weight: 600;
  text-decoration: none;
}

.dashboard-link:hover {
  background: var(--cms-color-primary-hover);
}
</style>

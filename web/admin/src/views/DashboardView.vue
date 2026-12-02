<script setup lang="ts">
import { RouterLink } from 'vue-router'

const placeholders = [
  { title: '内容', text: '页面区块、文章编辑器与媒体库已接入本地 mock，支持 revision 冲突提示。' },
  { title: '发布', text: '发布批次、预览与回滚将在 M3 接入。' },
  { title: '权限', text: '登录、会话与 RBAC 由 M1 后端提供。' },
] as const
</script>

<template>
  <section class="page">
    <header class="page__header">
      <div>
        <h1>概览</h1>
        <p>页面、文章与媒体库均使用本地 mock；M4 接管理端 API。</p>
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

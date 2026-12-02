<script setup lang="ts">
import { Button } from '@cms/ui'

const placeholders = [
  { title: '内容', text: '页面、文章与媒体库将在 M2 接入。' },
  { title: '发布', text: '发布批次、预览与回滚将在 M3 接入。' },
  { title: '权限', text: '登录、会话与 RBAC 由 M1 后端提供。' },
] as const
</script>

<template>
  <section class="page">
    <header class="page__header">
      <div>
        <h1>概览</h1>
        <p>管理端壳已就绪；当前仅验证工作区、路由与基础布局。</p>
      </div>
      <Button disabled>新建页面（M2）</Button>
    </header>

    <ul class="card-grid">
      <li v-for="item in placeholders" :key="item.title" class="card">
        <h2>{{ item.title }}</h2>
        <p>{{ item.text }}</p>
      </li>
    </ul>
  </section>
</template>

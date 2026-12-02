<script setup lang="ts">
import { Button } from '@cms/ui'

const navItems = [
  { href: '#main', label: '首页' },
  { href: '#about', label: '关于' },
] as const

const year = new Date().getFullYear()
</script>

<template>
  <div class="site-shell">
    <header class="site-header">
      <a class="site-brand" href="/">企业官网</a>
      <nav class="site-nav" aria-label="站点导航">
        <a v-for="item in navItems" :key="item.href" :href="item.href">{{ item.label }}</a>
      </nav>
    </header>

    <main id="main" class="site-main">
      <p class="site-kicker">M0 静态入口占位</p>
      <h1>公开站点壳已就绪</h1>
      <p class="site-lead">
        页面将在 M2 起由受 schema 约束的区块装配，M3 接入正式 SSG 发布流程。
        当前构建已执行客户端构建与构建时预渲染。
      </p>
      <Button variant="secondary" disabled>示例按钮（M2 启用）</Button>

      <section id="about" class="site-note">
        <h2>本页说明</h2>
        <p>
          此页面不连接真实后端接口，仅用于验证 Vite 构建、SSG 预渲染、设计令牌与基础组件。
        </p>
      </section>
    </main>

    <footer class="site-footer">
      <p>© {{ year }} CMS Site · M0 脚手架</p>
    </footer>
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

.site-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--cms-space-4);
  max-width: 1080px;
  width: 100%;
  margin: 0 auto;
  padding: var(--cms-space-5) var(--cms-space-4);
}

.site-brand {
  color: var(--cms-color-text);
  font-size: var(--cms-font-size-lg);
  font-weight: 700;
  text-decoration: none;
}

.site-nav {
  display: flex;
  gap: var(--cms-space-4);
}

.site-nav a {
  color: var(--cms-color-text-muted);
  text-decoration: none;
}

.site-nav a:hover {
  color: var(--cms-color-primary);
}

.site-main {
  flex: 1;
  max-width: 1080px;
  width: 100%;
  margin: 0 auto;
  padding: var(--cms-space-6) var(--cms-space-4);
}

.site-kicker {
  margin: 0 0 var(--cms-space-2);
  color: var(--cms-color-primary);
  font-size: var(--cms-font-size-sm);
  font-weight: 600;
  letter-spacing: 0.08em;
  text-transform: uppercase;
}

.site-main h1 {
  margin: 0 0 var(--cms-space-3);
  font-size: clamp(2rem, 5vw, 3rem);
  line-height: 1.2;
}

.site-lead {
  max-width: 46rem;
  margin: 0 0 var(--cms-space-5);
  color: var(--cms-color-text-muted);
  font-size: var(--cms-font-size-lg);
}

.site-note {
  max-width: 46rem;
  margin-top: var(--cms-space-6);
  padding: var(--cms-space-5);
  border: 1px solid var(--cms-color-border);
  border-radius: var(--cms-radius-md);
  background: var(--cms-color-bg);
}

.site-note h2 {
  margin: 0 0 var(--cms-space-2);
  font-size: var(--cms-font-size-md);
}

.site-note p {
  margin: 0;
  color: var(--cms-color-text-muted);
}

.site-footer {
  border-top: 1px solid var(--cms-color-border);
  padding: var(--cms-space-4);
  color: var(--cms-color-text-muted);
  font-size: var(--cms-font-size-sm);
  text-align: center;
}

.site-footer p {
  margin: 0;
}

@media (max-width: 600px) {
  .site-header {
    flex-direction: column;
    align-items: flex-start;
  }
}
</style>

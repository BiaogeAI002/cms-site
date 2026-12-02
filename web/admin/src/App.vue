<script setup lang="ts">
import { RouterLink, RouterView } from 'vue-router'

const navItems = [
  { to: '/', label: '概览' },
  { to: '/pages', label: '页面' },
  { to: '/articles', label: '文章' },
  { to: '/media', label: '媒体库' },
] as const
</script>

<template>
  <div class="app-shell">
    <aside class="app-sidebar">
      <p class="app-brand">CMS 管理端</p>
      <nav class="app-nav" aria-label="管理端主导航">
        <RouterLink v-for="item in navItems" :key="item.to" :to="item.to" class="app-nav__link">
          {{ item.label }}
        </RouterLink>
      </nav>
      <p class="app-sidebar__note">M2：页面、文章与媒体库（本地 mock）</p>
    </aside>

    <div class="app-main">
      <header class="app-header">
        <span>企业官网内容管理</span>
        <span class="app-badge">M2</span>
      </header>
      <main class="app-content">
        <RouterView />
      </main>
    </div>
  </div>
</template>

<style scoped>
.app-shell {
  display: grid;
  grid-template-columns: 240px minmax(0, 1fr);
  min-height: 100vh;
  background: var(--cms-color-bg);
  color: var(--cms-color-text);
}

.app-sidebar {
  display: flex;
  flex-direction: column;
  gap: var(--cms-space-5);
  padding: var(--cms-space-5) var(--cms-space-4);
  border-right: 1px solid var(--cms-color-border);
  background: var(--cms-color-surface);
}

.app-brand {
  margin: 0;
  font-size: var(--cms-font-size-lg);
  font-weight: 700;
}

.app-nav {
  display: flex;
  flex-direction: column;
  gap: var(--cms-space-1);
}

.app-sidebar__note {
  margin: auto 0 0;
  color: var(--cms-color-text-muted);
  font-size: var(--cms-font-size-sm);
  line-height: var(--cms-line-height);
}

.app-main {
  display: flex;
  min-width: 0;
  flex-direction: column;
}

.app-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: var(--cms-space-4) var(--cms-space-6);
  border-bottom: 1px solid var(--cms-color-border);
  background: var(--cms-color-surface);
  font-weight: 600;
}

.app-badge {
  padding: 2px 10px;
  border-radius: var(--cms-radius-full);
  background: var(--cms-color-bg);
  color: var(--cms-color-text-muted);
  font-size: var(--cms-font-size-sm);
}

.app-content {
  padding: var(--cms-space-6);
}

@media (max-width: 900px) {
  .app-shell {
    grid-template-columns: minmax(0, 1fr);
  }

  .app-sidebar {
    gap: var(--cms-space-3);
    border-right: 0;
    border-bottom: 1px solid var(--cms-color-border);
  }

  .app-nav {
    flex-direction: row;
    flex-wrap: wrap;
  }

  .app-sidebar__note {
    margin: 0;
  }

  .app-content {
    padding: var(--cms-space-4);
  }
}
</style>

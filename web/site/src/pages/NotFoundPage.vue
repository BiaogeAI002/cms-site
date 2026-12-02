<template>
  <main class="site-not-found" data-page="not-found">
    <h1 class="site-not-found__title">页面未找到</h1>
    <p class="site-not-found__hint">该地址可能已变更或内容已下线。</p>
    <a class="site-not-found__link" href="/">返回首页</a>
  </main>
</template>

<style scoped>
.site-not-found {
  display: flex;
  flex: 1;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: var(--cms-space-3);
  padding: var(--cms-space-6);
  font-family: var(--cms-font-family);
  text-align: center;
}

.site-not-found__title {
  margin: 0;
  font-size: var(--cms-font-size-xl);
}

.site-not-found__hint {
  margin: 0;
  color: var(--cms-color-text-muted);
}

.site-not-found__link {
  color: var(--cms-color-primary);
}
</style>

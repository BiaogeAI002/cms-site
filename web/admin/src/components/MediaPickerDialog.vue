<script setup lang="ts">
import { ref, watch } from 'vue'
import { errorMessage } from '../content/errors'
import { formatBytes, isImageMedia, type Media, type MediaList } from '../content/media'
import type { MediaRepository } from '../content/mock-media-repository'

const props = defineProps<{
  open: boolean
  repository: MediaRepository
}>()

const emit = defineEmits<{
  close: []
  select: [media: Media]
}>()

const query = ref('')
const page = ref(1)
const pageSize = 6
const items = ref<readonly Media[]>([])
const pagination = ref<MediaList['pagination']>({
  page: 1,
  page_size: pageSize,
  total: 0,
  total_pages: 0,
})
const loading = ref(false)
const error = ref('')
let loadToken = 0

/** 只列出图片：封面不接受 PDF；搜索与分页参数走契约 API-039。 */
async function load(targetPage = page.value): Promise<void> {
  const token = ++loadToken
  loading.value = true
  error.value = ''
  try {
    const result = await props.repository.list({
      kind: 'image',
      q: query.value.trim() || undefined,
      page: targetPage,
      page_size: pageSize,
    })
    if (token !== loadToken) return
    items.value = result.items
    pagination.value = result.pagination
    page.value = result.pagination.page
  } catch (reason) {
    if (token !== loadToken) return
    items.value = []
    error.value = `媒体加载失败：${errorMessage(reason)}`
  } finally {
    if (token === loadToken) loading.value = false
  }
}

watch(
  () => props.open,
  (open) => {
    if (!open) return
    query.value = ''
    void load(1)
  },
  { immediate: true },
)

function search(): void {
  void load(1)
}

function goToPage(target: number): void {
  if (target < 1 || target > pagination.value.total_pages) return
  void load(target)
}

function choose(media: Media): void {
  emit('select', media)
}
</script>

<template>
  <div
    v-if="open"
    class="media-picker"
    role="dialog"
    aria-modal="true"
    aria-labelledby="media-picker-title"
    tabindex="-1"
    @keydown.esc="emit('close')"
  >
    <div class="media-picker__backdrop" @click="emit('close')"></div>
    <section class="media-picker__panel">
      <header class="media-picker__header">
        <h2 id="media-picker-title">选择封面媒体</h2>
        <button type="button" data-testid="media-picker-close" @click="emit('close')">关闭</button>
      </header>

      <form class="media-picker__search" role="search" @submit.prevent="search">
        <label for="media-picker-query">搜索文件名</label>
        <input
          id="media-picker-query"
          v-model="query"
          type="search"
          maxlength="200"
          data-testid="media-picker-query"
        />
        <button type="submit" data-testid="media-picker-search">搜索</button>
      </form>

      <p v-if="loading" class="notice">正在加载媒体…</p>
      <p v-else-if="error" class="notice notice--danger" data-testid="media-picker-error">
        {{ error }}
      </p>
      <p
        v-else-if="items.length === 0"
        class="notice"
        data-testid="media-picker-empty"
      >
        没有匹配的图片；可在媒体库上传后再选择。
      </p>

      <ul v-else class="media-picker__list">
        <li v-for="media in items" :key="media.id" class="media-picker__item">
          <img
            v-if="isImageMedia(media)"
            class="media-picker__thumb"
            :src="media.url"
            :alt="media.alt_text ?? media.filename"
          />
          <div class="media-picker__info">
            <span class="media-picker__name">{{ media.filename }}</span>
            <span class="media-picker__meta">{{ formatBytes(media.size_bytes) }}</span>
          </div>
          <button type="button" data-testid="media-picker-select" @click="choose(media)">
            选择
          </button>
        </li>
      </ul>

      <footer class="media-picker__footer">
        <button
          type="button"
          :disabled="loading || pagination.page <= 1"
          data-testid="media-picker-prev"
          @click="goToPage(pagination.page - 1)"
        >
          上一页
        </button>
        <span data-testid="media-picker-page">
          第 {{ pagination.page }} / {{ Math.max(pagination.total_pages, 1) }} 页
        </span>
        <button
          type="button"
          :disabled="loading || pagination.page >= pagination.total_pages"
          data-testid="media-picker-next"
          @click="goToPage(pagination.page + 1)"
        >
          下一页
        </button>
      </footer>
    </section>
  </div>
</template>

<style scoped>
.media-picker {
  position: fixed;
  inset: 0;
  z-index: 20;
  display: grid;
  place-items: center;
  padding: var(--cms-space-4);
}

.media-picker__backdrop {
  position: absolute;
  inset: 0;
  background: rgb(15 23 42 / 45%);
}

.media-picker__panel {
  position: relative;
  display: flex;
  width: min(720px, 100%);
  max-height: 85vh;
  flex-direction: column;
  overflow: auto;
  padding: var(--cms-space-5);
  border-radius: var(--cms-radius-md);
  background: var(--cms-color-surface);
  box-shadow: var(--cms-shadow-md);
}

.media-picker__header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--cms-space-3);
  margin-bottom: var(--cms-space-3);
}

.media-picker__header h2 {
  margin: 0;
  font-size: var(--cms-font-size-lg);
}

.media-picker__search {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--cms-space-2);
  margin-bottom: var(--cms-space-3);
}

.media-picker__search input {
  min-width: 200px;
  flex: 1;
  padding: var(--cms-space-2);
  border: 1px solid var(--cms-color-border);
  border-radius: var(--cms-radius-sm);
  font: inherit;
}

.media-picker__list {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(180px, 1fr));
  gap: var(--cms-space-3);
  margin: 0 0 var(--cms-space-3);
  padding: 0;
  list-style: none;
}

.media-picker__item {
  display: grid;
  gap: var(--cms-space-2);
  align-content: start;
  padding: var(--cms-space-2);
  border: 1px solid var(--cms-color-border);
  border-radius: var(--cms-radius-sm);
}

.media-picker__thumb {
  width: 100%;
  aspect-ratio: 16 / 10;
  border-radius: var(--cms-radius-sm);
  background: var(--cms-color-bg);
  object-fit: cover;
}

.media-picker__info {
  display: grid;
  min-width: 0;
}

.media-picker__name {
  overflow: hidden;
  font-weight: 600;
  font-size: var(--cms-font-size-sm);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.media-picker__meta {
  color: var(--cms-color-text-muted);
  font-size: var(--cms-font-size-sm);
}

.media-picker__item button {
  justify-self: start;
  padding: var(--cms-space-1) var(--cms-space-3);
  border: 1px solid var(--cms-color-primary);
  border-radius: var(--cms-radius-sm);
  background: var(--cms-color-surface);
  color: var(--cms-color-primary);
  font: inherit;
  cursor: pointer;
}

.media-picker__footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--cms-space-3);
  padding-top: var(--cms-space-3);
  border-top: 1px solid var(--cms-color-border);
}

.media-picker__footer button {
  padding: var(--cms-space-1) var(--cms-space-3);
  border: 1px solid var(--cms-color-border);
  border-radius: var(--cms-radius-sm);
  background: var(--cms-color-surface);
  font: inherit;
  cursor: pointer;
}

.media-picker__footer button:disabled {
  cursor: not-allowed;
  opacity: 0.4;
}
</style>

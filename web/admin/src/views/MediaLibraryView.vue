<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { copyTextToClipboard } from '../content/clipboard'
import { getMockMediaRepository } from '../content/demo-content'
import { errorMessage } from '../content/errors'
import {
  formatBytes,
  inspectMediaFile,
  isImageMedia,
  isPdfMedia,
  type Media,
  type MediaKind,
  type MediaList,
  type MediaUploadInspection,
} from '../content/media'
import type { MediaRepository } from '../content/mock-media-repository'

const props = withDefaults(
  defineProps<{
    mediaRepository?: MediaRepository
  }>(),
  {
    mediaRepository: () => getMockMediaRepository(),
  },
)

const query = ref('')
const kind = ref<'all' | MediaKind>('all')
const page = ref(1)
const pageSize = ref(20)
const items = ref<readonly Media[]>([])
const pagination = ref<MediaList['pagination']>({
  page: 1,
  page_size: 20,
  total: 0,
  total_pages: 0,
})
const loading = ref(true)
const listError = ref('')

const fileInput = ref<HTMLInputElement | null>(null)
const selectedFile = ref<File | null>(null)
const inspection = ref<MediaUploadInspection | null>(null)
const inspecting = ref(false)
const uploading = ref(false)
const altText = ref('')
const uploadError = ref('')
const uploadMessage = ref('')
const uploadWarning = ref('')

const copiedId = ref('')
const copyError = ref('')
const deleteError = ref('')
const deleteMessage = ref('')
let loadToken = 0

async function loadMedia(targetPage = page.value): Promise<void> {
  const token = ++loadToken
  loading.value = true
  listError.value = ''
  try {
    const result = await props.mediaRepository.list({
      kind: kind.value === 'all' ? undefined : kind.value,
      q: query.value.trim() || undefined,
      page: targetPage,
      page_size: pageSize.value,
    })
    if (token !== loadToken) return
    items.value = result.items
    pagination.value = result.pagination
    page.value = result.pagination.page
  } catch (error) {
    if (token !== loadToken) return
    items.value = []
    listError.value = `媒体列表加载失败：${errorMessage(error)}`
  } finally {
    if (token === loadToken) loading.value = false
  }
}

onMounted(() => {
  void loadMedia(1)
})

function search(): void {
  void loadMedia(1)
}

function changeKind(): void {
  void loadMedia(1)
}

function changePage(next: number): void {
  if (next < 1 || next > pagination.value.total_pages) return
  void loadMedia(next)
}

/**
 * 选择文件后先按 magic number 预检，给出真实类型/大小和声明类型不一致的提示；
 * 真正的拒绝仍由仓库层的再次校验决定（模拟服务端 API-040）。
 */
async function onFileChange(event: Event): Promise<void> {
  const target = event.target
  if (!(target instanceof HTMLInputElement)) return
  const file = target.files?.[0] ?? null
  selectedFile.value = file
  inspection.value = null
  uploadError.value = ''
  uploadMessage.value = ''
  uploadWarning.value = ''
  if (!file) return

  inspecting.value = true
  try {
    const result = await inspectMediaFile(file)
    inspection.value = result
    if (result.error) {
      uploadError.value = result.error.message
    } else if (result.declaredMismatch) {
      uploadWarning.value = `浏览器声明类型为 ${file.type || '未知'}，实际文件头为 ${result.mime}；上传将按文件头类型存储。`
    }
  } catch (error) {
    uploadError.value = `读取文件失败：${errorMessage(error)}`
  } finally {
    inspecting.value = false
  }
}

async function upload(): Promise<void> {
  const file = selectedFile.value
  if (!file || inspecting.value || uploading.value) return
  if (inspection.value?.error) {
    uploadError.value = inspection.value.error.message
    return
  }

  uploading.value = true
  uploadError.value = ''
  uploadMessage.value = ''
  try {
    const media = await props.mediaRepository.upload({ file, altText: altText.value })
    uploadMessage.value = `已上传 ${media.filename}（${media.mime_type}，${formatBytes(media.size_bytes)}）。`
    uploadWarning.value = ''
    selectedFile.value = null
    inspection.value = null
    altText.value = ''
    if (fileInput.value) fileInput.value.value = ''
    await loadMedia(1)
  } catch (error) {
    uploadError.value = `上传失败：${errorMessage(error)}`
  } finally {
    uploading.value = false
  }
}

function referencesFor(media: Media): readonly string[] {
  return props.mediaRepository.references(media.id)
}

async function copyUrl(media: Media): Promise<void> {
  copyError.value = ''
  try {
    await copyTextToClipboard(media.url)
    copiedId.value = media.id
  } catch (error) {
    copiedId.value = ''
    copyError.value = `复制失败：${errorMessage(error)}`
  }
}

async function removeMedia(media: Media): Promise<void> {
  deleteError.value = ''
  deleteMessage.value = ''
  const references = referencesFor(media)
  if (references.length > 0) {
    deleteError.value = `媒体仍被引用，不能删除：${references.join('、')}`
    return
  }
  if (typeof window !== 'undefined' && !window.confirm(`确认删除 ${media.filename}？`)) return

  try {
    await props.mediaRepository.delete(media.id)
    deleteMessage.value = `已删除 ${media.filename}。`
    const nextPage = items.value.length === 1 && page.value > 1 ? page.value - 1 : page.value
    await loadMedia(nextPage)
  } catch (error) {
    deleteError.value = `删除失败：${errorMessage(error)}`
  }
}
</script>

<template>
  <section class="media-library">
    <header class="page__header">
      <div>
        <h1>媒体库</h1>
        <p>
          上传前按文件头（magic number）预检，仓库层再校验一次；删除被页面/文章引用的媒体会被拒绝。
        </p>
      </div>
    </header>

    <section class="media-library__upload" aria-labelledby="media-upload-title">
      <h2 id="media-upload-title">上传媒体</h2>
      <div class="media-library__upload-grid">
        <label class="media-library__field">
          <span>文件</span>
          <input
            ref="fileInput"
            type="file"
            accept="image/jpeg,image/png,image/webp,image/gif,application/pdf"
            data-testid="upload-file"
            @change="onFileChange"
          />
        </label>
        <label class="media-library__field">
          <span>替代文本（可选）</span>
          <input
            v-model="altText"
            type="text"
            maxlength="200"
            data-testid="upload-alt"
            :disabled="uploading"
          />
        </label>
        <button
          type="button"
          class="media-library__upload-button"
          :disabled="!selectedFile || inspecting || uploading || Boolean(uploadError)"
          data-testid="upload-button"
          @click="upload"
        >
          {{ uploading ? '上传中…' : '上传' }}
        </button>
      </div>

      <p v-if="inspecting" class="notice" data-testid="upload-inspecting">正在读取文件头…</p>
      <p v-if="inspection?.mime && !inspection.error" class="notice" data-testid="detected-type">
        检测到类型：{{ inspection.mime }} · {{ formatBytes(inspection.sizeBytes) }}
      </p>
      <p v-if="uploadWarning" class="notice notice--danger" data-testid="upload-warning">
        {{ uploadWarning }}
      </p>
      <p v-if="uploadError" class="notice notice--danger" data-testid="upload-error">
        {{ uploadError }}
      </p>
      <p v-if="uploadMessage" class="notice notice--success" data-testid="upload-message">
        {{ uploadMessage }}
      </p>
    </section>

    <form class="media-library__filters" role="search" @submit.prevent="search">
      <label class="media-library__field">
        <span>搜索文件名</span>
        <input v-model="query" type="search" maxlength="200" data-testid="media-search" />
      </label>
      <label class="media-library__field">
        <span>类型</span>
        <select v-model="kind" data-testid="media-kind" @change="changeKind">
          <option value="all">全部</option>
          <option value="image">图片</option>
          <option value="document">文档</option>
        </select>
      </label>
      <button type="submit" data-testid="media-search-button">搜索</button>
    </form>

    <p v-if="copyError" class="notice notice--danger" data-testid="copy-error">{{ copyError }}</p>
    <p v-if="copiedId" class="notice notice--success" data-testid="copy-message">
      已复制媒体 URL。
    </p>
    <p v-if="deleteError" class="notice notice--danger" data-testid="delete-error">{{ deleteError }}</p>
    <p v-if="deleteMessage" class="notice notice--success" data-testid="delete-message">
      {{ deleteMessage }}
    </p>

    <p v-if="loading" class="notice">正在加载媒体…</p>
    <p v-else-if="listError" class="notice notice--danger" data-testid="list-error">
      {{ listError }}
      <button type="button" data-testid="retry-list" @click="loadMedia(page)">重试</button>
    </p>
    <p v-else-if="items.length === 0" class="notice" data-testid="empty-list">
      当前筛选条件下没有媒体。
    </p>

    <ul v-else class="media-library__grid">
      <li
        v-for="media in items"
        :key="media.id"
        class="media-library__card"
        data-testid="media-item"
      >
        <img
          v-if="isImageMedia(media)"
          class="media-library__thumb"
          :src="media.url"
          :alt="media.alt_text ?? media.filename"
        />
        <div v-else class="media-library__thumb media-library__thumb--document">
          {{ isPdfMedia(media) ? 'PDF' : media.mime_type }}
        </div>

        <div class="media-library__info">
          <span class="media-library__name">{{ media.filename }}</span>
          <span class="media-library__meta">
            {{ media.mime_type }} · {{ formatBytes(media.size_bytes) }}
            <template v-if="media.width && media.height">
              · {{ media.width }}×{{ media.height }}
            </template>
          </span>
          <span v-if="media.alt_text" class="media-library__alt">替代文本：{{ media.alt_text }}</span>
          <span
            v-if="referencesFor(media).length > 0"
            class="media-library__reference"
            data-testid="media-reference"
          >
            被引用：{{ referencesFor(media).join('、') }}
          </span>
        </div>

        <div class="media-library__actions">
          <button type="button" data-testid="copy-url" @click="copyUrl(media)">复制 URL</button>
          <button
            type="button"
            :disabled="referencesFor(media).length > 0"
            :title="referencesFor(media).length > 0 ? `被引用：${referencesFor(media).join('、')}` : '删除媒体'"
            data-testid="delete-media"
            @click="removeMedia(media)"
          >
            删除
          </button>
        </div>
      </li>
    </ul>

    <footer class="media-library__pagination">
      <button
        type="button"
        :disabled="pagination.page <= 1"
        data-testid="prev-page"
        @click="changePage(pagination.page - 1)"
      >
        上一页
      </button>
      <span data-testid="page-info">
        第 {{ pagination.page }} / {{ Math.max(pagination.total_pages, 1) }} 页 · 共
        {{ pagination.total }} 个媒体
      </span>
      <button
        type="button"
        :disabled="pagination.page >= pagination.total_pages"
        data-testid="next-page"
        @click="changePage(pagination.page + 1)"
      >
        下一页
      </button>
    </footer>
  </section>
</template>

<style scoped>
.media-library {
  max-width: 1200px;
}

.media-library__upload,
.media-library__filters {
  margin-bottom: var(--cms-space-4);
  padding: var(--cms-space-4);
  border: 1px solid var(--cms-color-border);
  border-radius: var(--cms-radius-md);
  background: var(--cms-color-surface);
}

.media-library__upload h2 {
  margin: 0 0 var(--cms-space-3);
  font-size: var(--cms-font-size-md);
}

.media-library__upload-grid,
.media-library__filters {
  display: flex;
  flex-wrap: wrap;
  align-items: end;
  gap: var(--cms-space-3);
}

.media-library__field {
  display: grid;
  min-width: 180px;
  flex: 1;
  gap: var(--cms-space-1);
  font-size: var(--cms-font-size-sm);
}

.media-library__field input,
.media-library__field select {
  padding: var(--cms-space-2);
  border: 1px solid var(--cms-color-border);
  border-radius: var(--cms-radius-sm);
  font: inherit;
}

.media-library__upload-button,
.media-library__filters button {
  padding: var(--cms-space-2) var(--cms-space-4);
  border: 1px solid var(--cms-color-primary);
  border-radius: var(--cms-radius-sm);
  background: var(--cms-color-primary);
  color: var(--cms-color-primary-contrast);
  font: inherit;
  font-weight: 600;
  cursor: pointer;
}

.media-library__upload-button:disabled {
  cursor: not-allowed;
  opacity: 0.5;
}

.media-library__grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
  gap: var(--cms-space-4);
  margin: 0 0 var(--cms-space-4);
  padding: 0;
  list-style: none;
}

.media-library__card {
  display: grid;
  gap: var(--cms-space-2);
  align-content: start;
  padding: var(--cms-space-3);
  border: 1px solid var(--cms-color-border);
  border-radius: var(--cms-radius-md);
  background: var(--cms-color-surface);
}

.media-library__thumb {
  width: 100%;
  aspect-ratio: 16 / 10;
  border-radius: var(--cms-radius-sm);
  background: var(--cms-color-bg);
  object-fit: cover;
}

.media-library__thumb--document {
  display: grid;
  place-items: center;
  color: var(--cms-color-primary);
  font-weight: 700;
}

.media-library__info {
  display: grid;
  gap: 2px;
  min-width: 0;
}

.media-library__name {
  overflow: hidden;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.media-library__meta,
.media-library__alt {
  color: var(--cms-color-text-muted);
  font-size: var(--cms-font-size-sm);
}

.media-library__reference {
  color: var(--cms-color-danger);
  font-size: var(--cms-font-size-sm);
}

.media-library__actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--cms-space-2);
}

.media-library__actions button {
  padding: var(--cms-space-1) var(--cms-space-3);
  border: 1px solid var(--cms-color-border);
  border-radius: var(--cms-radius-sm);
  background: var(--cms-color-surface);
  color: var(--cms-color-primary);
  font: inherit;
  font-size: var(--cms-font-size-sm);
  cursor: pointer;
}

.media-library__actions button:disabled {
  cursor: not-allowed;
  opacity: 0.4;
}

.media-library__pagination {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--cms-space-3);
}

.media-library__pagination button {
  padding: var(--cms-space-1) var(--cms-space-3);
  border: 1px solid var(--cms-color-border);
  border-radius: var(--cms-radius-sm);
  background: var(--cms-color-surface);
  font: inherit;
  cursor: pointer;
}

.media-library__pagination button:disabled {
  cursor: not-allowed;
  opacity: 0.4;
}
</style>

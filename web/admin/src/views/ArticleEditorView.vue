<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { RouterLink, useRouter } from 'vue-router'
import MediaPickerDialog from '../components/MediaPickerDialog.vue'
import RichTextFragmentEditor from '../components/RichTextFragmentEditor.vue'
import SeoFields from '../components/SeoFields.vue'
import {
  CONTENT_STATUS_LABELS,
  articleToForm,
  canSubmitReview,
  createEmptyArticleForm,
  detectUnsupportedRichText,
  formToCreateRequest,
  formToUpdateRequest,
  isEditableStatus,
  validateArticleForm,
  type ArticleDetail,
  type ArticleForm,
  type Channel,
  type ContentStatus,
  type Tag,
} from '../content/article'
import type { ContentCatalogRepository } from '../content/catalog'
import {
  getMockArticleRepository,
  getMockCatalogRepository,
  getMockMediaRepository,
} from '../content/demo-content'
import { ConflictError, errorMessage } from '../content/errors'
import { formatBytes, type Media } from '../content/media'
import type { ArticleRepository } from '../content/mock-article-repository'
import type { MediaRepository } from '../content/mock-media-repository'
import { useUnsavedChangesGuard } from '../editor/use-unsaved-changes'

const props = withDefaults(
  defineProps<{
    articleId?: string
    articleRepository?: ArticleRepository
    mediaRepository?: MediaRepository
    catalogRepository?: ContentCatalogRepository
  }>(),
  {
    articleRepository: () => getMockArticleRepository(),
    mediaRepository: () => getMockMediaRepository(),
    catalogRepository: () => getMockCatalogRepository(),
  },
)

const router = useRouter()
const form = ref<ArticleForm>(createEmptyArticleForm())
const article = ref<ArticleDetail | null>(null)
const channels = ref<readonly Channel[]>([])
const tags = ref<readonly Tag[]>([])
const selectedCover = ref<Media | null>(null)
const loading = ref(true)
const loadError = ref('')
const catalogError = ref('')
const storageIssues = ref<readonly string[]>([])
const saving = ref(false)
const submitting = ref(false)
const saveMessage = ref('')
const saveError = ref('')
const conflict = ref<{ message: string; currentRevision?: number } | null>(null)
const showErrors = ref(false)
const pickerOpen = ref(false)
const baseline = ref('')
const unsupportedFormatTags = ref<readonly string[]>([])
const formatLossAcknowledged = ref(false)
const formatLossError = ref('')

const isNew = computed(() => !props.articleId)
const status = computed<ContentStatus>(() => article.value?.status ?? 'draft')
const statusLabel = computed(() => CONTENT_STATUS_LABELS[status.value])
const canEdit = computed(() => isNew.value || (article.value ? isEditableStatus(article.value.status) : false))
const isDirty = computed(() => baseline.value.length > 0 && JSON.stringify(form.value) !== baseline.value)
const errors = computed(() => validateArticleForm(form.value))
const errorCount = computed(() => Object.keys(errors.value).length)
const hasUnsupportedFormats = computed(() => unsupportedFormatTags.value.length > 0)
const selectableChannels = computed(() =>
  channels.value.filter(
    (channel) => channel.status === 'enabled' || channel.id === form.value.channelId,
  ),
)

useUnsavedChangesGuard(() => isDirty.value)

function setBaseline(): void {
  baseline.value = JSON.stringify(form.value)
}

/**
 * 文章正文里如果有编辑器无法表达的 HTML（图片、表格、内联格式等），
 * 保存会把它们降级或移除；必须在界面上提示并等待用户明确确认。
 */
function setUnsupportedFormats(html: string): void {
  unsupportedFormatTags.value = detectUnsupportedRichText(html).unsupportedTags
  formatLossAcknowledged.value = false
  formatLossError.value = ''
}

function acknowledgeFormatLoss(): void {
  formatLossAcknowledged.value = true
  formatLossError.value = ''
}

function cancelUnsupportedEdit(): void {
  void router.push({ name: 'articles' })
}

async function loadCatalogs(): Promise<void> {
  catalogError.value = ''
  try {
    const [channelList, tagList] = await Promise.all([
      props.catalogRepository.listChannels(),
      props.catalogRepository.listTags(),
    ])
    channels.value = channelList
    tags.value = tagList
  } catch (error) {
    catalogError.value = `频道/标签加载失败：${errorMessage(error)}`
  }
}

async function resolveCover(mediaId: string | null): Promise<void> {
  selectedCover.value = null
  if (!mediaId) return
  try {
    selectedCover.value = (await props.mediaRepository.get(mediaId)) ?? null
  } catch {
    // 封面媒体已被删除或加载失败时仍保留 cover_media_id，用户可重新选择。
    selectedCover.value = null
  }
}

async function loadArticle(): Promise<void> {
  loading.value = true
  loadError.value = ''
  conflict.value = null
  saveError.value = ''
  saveMessage.value = ''

  if (isNew.value) {
    form.value = createEmptyArticleForm(channels.value[0]?.id ?? '')
    article.value = null
    selectedCover.value = null
    storageIssues.value = []
    setUnsupportedFormats('')
    setBaseline()
    loading.value = false
    return
  }

  try {
    const loaded = await props.articleRepository.load(props.articleId as string)
    if (!loaded) {
      article.value = null
      loadError.value = `未找到文章 ${props.articleId}；当前为本地 mock，M4 接 API-027 文章详情。`
      return
    }

    article.value = loaded
    form.value = articleToForm(loaded)
    setUnsupportedFormats(loaded.body_html)
    setBaseline()
    storageIssues.value = props.articleRepository.getIssues?.() ?? []
    await resolveCover(loaded.cover_media_id)
  } catch (error) {
    loadError.value = `加载文章失败：${errorMessage(error)}`
  } finally {
    loading.value = false
  }
}

async function resetStorage(): Promise<void> {
  if (!props.articleRepository.reset) return
  try {
    await props.articleRepository.reset()
    await loadArticle()
    saveMessage.value = '已重置本地 mock 数据。'
  } catch (error) {
    saveError.value = `重置失败：${errorMessage(error)}`
  }
}

onMounted(async () => {
  await loadCatalogs()
  await loadArticle()
})

// 同一编辑器实例切换到另一篇文章（例如路由参数变化）时重新加载文档。
watch(
  () => props.articleId,
  () => {
    void loadArticle()
  },
)

function toggleTag(tagId: string, event: Event): void {
  const checked = event.target instanceof HTMLInputElement ? event.target.checked : false
  const next = new Set(form.value.tagIds)
  if (checked) next.add(tagId)
  else next.delete(tagId)
  form.value.tagIds = [...next]
}

function selectCover(media: Media): void {
  form.value.coverMediaId = media.id
  selectedCover.value = media
  pickerOpen.value = false
}

function removeCover(): void {
  form.value.coverMediaId = null
  selectedCover.value = null
}

async function saveDraft(): Promise<void> {
  if (!canEdit.value || saving.value) return
  showErrors.value = true
  saveError.value = ''
  saveMessage.value = ''
  formatLossError.value = ''

  if (hasUnsupportedFormats.value && !formatLossAcknowledged.value) {
    formatLossError.value =
      '保存已取消：此内容包含暂不支持的格式，请先在上方确认这些格式将被移除，或取消编辑。'
    return
  }
  if (errorCount.value > 0) return

  saving.value = true
  try {
    if (isNew.value) {
      const created = await props.articleRepository.create(formToCreateRequest(form.value))
      article.value = created
      form.value = articleToForm(created)
      setUnsupportedFormats(created.body_html)
      setBaseline()
      saveMessage.value = `已创建文章：修订 ${created.revision}（草稿）。`
      await router.replace({ name: 'article-editor', params: { articleId: created.id } })
    } else {
      const current = article.value
      if (!current) return
      const saved = await props.articleRepository.update(
        current.id,
        formToUpdateRequest(form.value, current.revision),
      )
      article.value = saved
      form.value = articleToForm(saved)
      setUnsupportedFormats(saved.body_html)
      setBaseline()
      conflict.value = null
      saveMessage.value = `已保存：修订 ${saved.revision}（${CONTENT_STATUS_LABELS[saved.status]}）。`
    }
  } catch (error) {
    if (error instanceof ConflictError) {
      // 409 不自动重试、不覆盖本地修改；由用户明确选择加载最新修订或继续核对。
      conflict.value = { message: error.message, currentRevision: error.currentRevision }
    } else {
      saveError.value = `保存失败：${errorMessage(error)}`
    }
  } finally {
    saving.value = false
  }
}

async function reloadAfterConflict(): Promise<void> {
  conflict.value = null
  await loadArticle()
  saveMessage.value = '已加载服务器最新修订；请重新核对并合并你的修改。'
}

async function submitForReview(): Promise<void> {
  const current = article.value
  if (!current || submitting.value) return
  if (isDirty.value) {
    saveError.value = '请先保存草稿，再提交审核。'
    return
  }

  submitting.value = true
  saveError.value = ''
  saveMessage.value = ''
  try {
    const updated = await props.articleRepository.submitReview(current.id, current.revision)
    article.value = updated
    form.value = articleToForm(updated)
    setBaseline()
    saveMessage.value = `已提交审核：修订 ${updated.revision}（${CONTENT_STATUS_LABELS[updated.status]}）。`
  } catch (error) {
    if (error instanceof ConflictError) {
      conflict.value = { message: error.message, currentRevision: error.currentRevision }
    } else {
      saveError.value = `提交审核失败：${errorMessage(error)}`
    }
  } finally {
    submitting.value = false
  }
}
</script>

<template>
  <section class="article-editor">
    <p v-if="loading" class="notice">正在加载文章…</p>

    <template v-else-if="loadError">
      <p class="notice notice--danger" data-testid="load-error">
        {{ loadError }}
        <RouterLink to="/articles">返回文章列表</RouterLink>
      </p>
      <ul v-if="storageIssues.length > 0" class="notice notice--danger" data-testid="storage-issues">
        <li v-for="issue in storageIssues" :key="issue">{{ issue }}</li>
        <li v-if="articleRepository.reset">
          <button type="button" data-testid="reset-storage" @click="resetStorage">重置本地 mock 数据</button>
        </li>
      </ul>
    </template>

    <template v-else>
      <header class="article-editor__header">
        <div>
          <h1>{{ isNew ? '新建文章' : form.title || '未命名文章' }}</h1>
          <p class="article-editor__meta">
            <span class="article-editor__status" :class="`article-editor__status--${status}`" data-testid="article-status">
              {{ statusLabel }}
            </span>
            <span v-if="article" data-testid="article-revision">revision {{ article.revision }}</span>
            <span v-if="article?.path">{{ article.path }}</span>
            <span v-else>尚未保存</span>
          </p>
        </div>
        <div class="article-editor__actions">
          <span v-if="isDirty" class="article-editor__dirty" data-testid="dirty-indicator">未保存</span>
          <button
            type="button"
            class="article-editor__save"
            :disabled="!canEdit || saving"
            data-testid="save-article"
            @click="saveDraft"
          >
            {{ saving ? '保存中…' : '保存草稿' }}
          </button>
          <button
            v-if="article && canSubmitReview(article.status)"
            type="button"
            class="article-editor__submit"
            :disabled="submitting"
            data-testid="submit-review"
            @click="submitForReview"
          >
            {{ submitting ? '提交中…' : '提交审核' }}
          </button>
        </div>
      </header>

      <p v-if="catalogError" class="notice notice--danger" data-testid="catalog-error">
        {{ catalogError }}
      </p>
      <ul v-if="storageIssues.length > 0" class="notice notice--danger" data-testid="storage-issues">
        <li v-for="issue in storageIssues" :key="issue">{{ issue }}</li>
        <li v-if="articleRepository.reset">
          <button type="button" data-testid="reset-storage" @click="resetStorage">重置本地 mock 数据</button>
        </li>
      </ul>
      <p v-if="saveMessage" class="notice notice--success" data-testid="save-message">{{ saveMessage }}</p>
      <p v-if="saveError" class="notice notice--danger" data-testid="save-error">{{ saveError }}</p>

      <section
        v-if="hasUnsupportedFormats"
        class="notice notice--danger"
        data-testid="unsupported-format-notice"
      >
        <p><strong>此内容包含暂不支持的格式，保存将丢失。</strong></p>
        <p>
          检测到：{{ unsupportedFormatTags.join('、') }}。M2 编辑器只保留小标题、段落、无序列表、
          引用与换行；图片、表格、内联格式等会在保存时被移除或改为纯文本。
        </p>
        <div v-if="!formatLossAcknowledged" class="article-editor__conflict-actions">
          <button type="button" data-testid="acknowledge-format-loss" @click="acknowledgeFormatLoss">
            继续编辑（保存将丢失这些格式）
          </button>
          <button type="button" data-testid="cancel-format-loss" @click="cancelUnsupportedEdit">
            取消并返回文章列表
          </button>
        </div>
        <p v-else data-testid="format-loss-acknowledged">
          已确认：继续保存会移除上述格式。
        </p>
      </section>
      <p v-if="formatLossError" class="notice notice--danger" data-testid="format-loss-error">
        {{ formatLossError }}
      </p>

      <section v-if="conflict" class="notice notice--danger" data-testid="conflict-notice">
        <p>{{ conflict.message }}</p>
        <p>
          本地修改未被覆盖。请加载服务器最新修订后重新合并；继续保存仍会以旧修订提交并再次冲突。
        </p>
        <div class="article-editor__conflict-actions">
          <button type="button" data-testid="conflict-reload" @click="reloadAfterConflict">
            加载最新修订（放弃本地修改）
          </button>
          <button type="button" data-testid="conflict-dismiss" @click="conflict = null">
            保留本地修改
          </button>
        </div>
      </section>

      <p v-if="!canEdit" class="notice" data-testid="readonly-notice">
        当前状态为「{{ statusLabel }}」，内容已锁定，不能编辑；已下线内容可重新提交审核，待审内容需等待审核结果。
      </p>
      <p
        v-if="showErrors && errorCount > 0"
        class="notice notice--danger"
        data-testid="validation-summary"
      >
        请修正 {{ errorCount }} 个字段后再保存。
      </p>

      <fieldset class="article-editor__fields" :disabled="!canEdit">
        <legend class="visually-hidden">文章内容</legend>
        <div class="article-editor__grid">
          <div class="article-editor__main">
            <label class="article-editor__field">
              <span>标题</span>
              <input v-model="form.title" type="text" maxlength="200" data-testid="article-title" />
              <small v-if="showErrors && errors.title" class="article-editor__error" data-testid="error-title">
                {{ errors.title }}
              </small>
            </label>

            <label class="article-editor__field">
              <span>slug</span>
              <input v-model="form.slug" type="text" maxlength="80" data-testid="article-slug" />
              <small class="article-editor__hint">小写字母、数字与连字符；与页面共享站点命名空间。</small>
              <small v-if="showErrors && errors.slug" class="article-editor__error" data-testid="error-slug">
                {{ errors.slug }}
              </small>
            </label>

            <label class="article-editor__field">
              <span>所属频道</span>
              <select v-model="form.channelId" data-testid="article-channel">
                <option value="">请选择频道</option>
                <option v-for="channel in selectableChannels" :key="channel.id" :value="channel.id">
                  {{ channel.name }}（{{ channel.path }}）
                </option>
              </select>
              <small v-if="showErrors && errors.channelId" class="article-editor__error" data-testid="error-channel">
                {{ errors.channelId }}
              </small>
            </label>

            <label class="article-editor__field">
              <span>摘要</span>
              <textarea
                v-model="form.summary"
                rows="3"
                maxlength="500"
                data-testid="article-summary"
              ></textarea>
              <small class="article-editor__hint">{{ form.summary.length }} / 500</small>
              <small v-if="showErrors && errors.summary" class="article-editor__error" data-testid="error-summary">
                {{ errors.summary }}
              </small>
            </label>

            <section class="article-editor__section" aria-labelledby="article-tags-title">
              <h2 id="article-tags-title">标签</h2>
              <p v-if="tags.length === 0" class="article-editor__hint">暂无标签；标签管理不在 M2 范围。</p>
              <div v-else class="article-editor__tags" data-testid="article-tags">
                <label v-for="tag in tags" :key="tag.id" class="article-editor__tag">
                  <input
                    type="checkbox"
                    :value="tag.id"
                    :checked="form.tagIds.includes(tag.id)"
                    data-testid="tag-option"
                    @change="toggleTag(tag.id, $event)"
                  />
                  {{ tag.name }}
                </label>
              </div>
              <small v-if="showErrors && errors.tags" class="article-editor__error" data-testid="error-tags">
                {{ errors.tags }}
              </small>
            </section>

            <section class="article-editor__section" aria-labelledby="article-body-title">
              <h2 id="article-body-title">正文</h2>
              <p class="article-editor__hint">
                结构化片段保存为契约的 body_html；不支持自定义 HTML/JS，服务端仍会按白名单复验。
              </p>
              <RichTextFragmentEditor v-model:fragments="form.fragments" />
              <small v-if="showErrors && errors.body" class="article-editor__error" data-testid="error-body">
                {{ errors.body }}
              </small>
            </section>
          </div>

          <aside class="article-editor__side">
            <section class="article-editor__section" aria-labelledby="article-cover-title">
              <h2 id="article-cover-title">封面</h2>
              <div v-if="selectedCover" class="article-editor__cover" data-testid="selected-cover">
                <img :src="selectedCover.url" :alt="selectedCover.alt_text ?? selectedCover.filename" />
                <div>
                  <p>{{ selectedCover.filename }}</p>
                  <small>{{ formatBytes(selectedCover.size_bytes) }}</small>
                </div>
              </div>
              <p v-else-if="form.coverMediaId" class="article-editor__hint" data-testid="cover-unresolved">
                已选择媒体 ID：{{ form.coverMediaId }}（媒体详情加载失败，可重新选择）。
              </p>
              <p v-else class="article-editor__hint">尚未选择封面。</p>
              <p class="article-editor__hint">
                本地 mock 上传的媒体仅在当前会话保留，刷新后封面可能无法解析。
              </p>
              <div class="article-editor__cover-actions">
                <button type="button" data-testid="choose-cover" @click="pickerOpen = true">
                  从媒体库选择
                </button>
                <button
                  v-if="form.coverMediaId"
                  type="button"
                  data-testid="remove-cover"
                  @click="removeCover"
                >
                  移除封面
                </button>
              </div>
            </section>

            <SeoFields v-model:seo="form.seo" :errors="errors" :show-errors="showErrors" />
          </aside>
        </div>
      </fieldset>
    </template>

    <MediaPickerDialog
      :open="pickerOpen"
      :repository="mediaRepository"
      @close="pickerOpen = false"
      @select="selectCover"
    />
  </section>
</template>

<style scoped>
.article-editor {
  max-width: 1320px;
}

.article-editor__header {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--cms-space-3);
  margin-bottom: var(--cms-space-4);
}

.article-editor__header h1 {
  margin: 0 0 var(--cms-space-1);
  font-size: var(--cms-font-size-xl);
}

.article-editor__meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--cms-space-2);
  margin: 0;
  color: var(--cms-color-text-muted);
  font-size: var(--cms-font-size-sm);
}

.article-editor__status {
  padding: 2px 8px;
  border-radius: var(--cms-radius-full);
  background: var(--cms-color-bg);
  color: var(--cms-color-text);
  font-weight: 600;
}

.article-editor__status--draft {
  color: var(--cms-color-primary);
}

.article-editor__status--pending_review {
  color: #b45309;
}

.article-editor__status--approved,
.article-editor__status--published {
  color: #047857;
}

.article-editor__status--offline {
  color: var(--cms-color-danger);
}

.article-editor__actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--cms-space-3);
}

.article-editor__dirty {
  padding: 2px 8px;
  border-radius: var(--cms-radius-full);
  background: var(--cms-color-bg);
  color: var(--cms-color-danger);
  font-size: var(--cms-font-size-sm);
  font-weight: 600;
}

.article-editor__save,
.article-editor__submit {
  padding: var(--cms-space-2) var(--cms-space-4);
  border: 0;
  border-radius: var(--cms-radius-sm);
  background: var(--cms-color-primary);
  color: var(--cms-color-primary-contrast);
  font: inherit;
  font-weight: 600;
  cursor: pointer;
}

.article-editor__submit {
  border: 1px solid var(--cms-color-primary);
  background: var(--cms-color-surface);
  color: var(--cms-color-primary);
}

.article-editor__save:disabled,
.article-editor__submit:disabled {
  cursor: not-allowed;
  opacity: 0.5;
}

.article-editor__conflict-actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--cms-space-2);
}

.article-editor__conflict-actions button,
.article-editor__cover-actions button {
  padding: var(--cms-space-1) var(--cms-space-3);
  border: 1px solid var(--cms-color-border);
  border-radius: var(--cms-radius-sm);
  background: var(--cms-color-surface);
  color: var(--cms-color-primary);
  font: inherit;
  cursor: pointer;
}

.article-editor__fields {
  min-width: 0;
  margin: 0;
  padding: 0;
  border: 0;
}

.article-editor__grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(280px, 360px);
  gap: var(--cms-space-4);
  align-items: start;
}

.article-editor__main,
.article-editor__side {
  display: grid;
  gap: var(--cms-space-4);
  min-width: 0;
}

.article-editor__side {
  padding: var(--cms-space-4);
  border: 1px solid var(--cms-color-border);
  border-radius: var(--cms-radius-md);
  background: var(--cms-color-surface);
}

.article-editor__section {
  display: grid;
  gap: var(--cms-space-2);
  padding: var(--cms-space-4);
  border: 1px solid var(--cms-color-border);
  border-radius: var(--cms-radius-md);
  background: var(--cms-color-surface);
}

.article-editor__section h2 {
  margin: 0;
  font-size: var(--cms-font-size-md);
}

.article-editor__field {
  display: grid;
  gap: var(--cms-space-1);
  margin-bottom: var(--cms-space-3);
}

.article-editor__field > span {
  font-weight: 600;
  font-size: var(--cms-font-size-sm);
}

.article-editor__field input,
.article-editor__field textarea,
.article-editor__field select {
  width: 100%;
  padding: var(--cms-space-2);
  border: 1px solid var(--cms-color-border);
  border-radius: var(--cms-radius-sm);
  font: inherit;
}

.article-editor__field textarea {
  resize: vertical;
}

.article-editor__hint {
  margin: 0;
  color: var(--cms-color-text-muted);
  font-size: var(--cms-font-size-sm);
}

.article-editor__error {
  color: var(--cms-color-danger);
  font-size: var(--cms-font-size-sm);
}

.article-editor__tags {
  display: flex;
  flex-wrap: wrap;
  gap: var(--cms-space-3);
}

.article-editor__tag {
  display: flex;
  align-items: center;
  gap: var(--cms-space-1);
  font-size: var(--cms-font-size-sm);
}

.article-editor__cover {
  display: flex;
  align-items: center;
  gap: var(--cms-space-2);
}

.article-editor__cover img {
  width: 96px;
  height: 60px;
  border-radius: var(--cms-radius-sm);
  background: var(--cms-color-bg);
  object-fit: cover;
}

.article-editor__cover p {
  margin: 0;
  font-weight: 600;
  font-size: var(--cms-font-size-sm);
}

.article-editor__cover-actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--cms-space-2);
}

.visually-hidden {
  position: absolute;
  width: 1px;
  height: 1px;
  margin: -1px;
  padding: 0;
  overflow: hidden;
  clip: rect(0 0 0 0);
  white-space: nowrap;
  border: 0;
}

@media (max-width: 1000px) {
  .article-editor__grid {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>

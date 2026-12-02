<script setup lang="ts">
import {
  BlockRenderer,
  createMockBlockDataResolver,
  defaultBlockDefinitions,
  resolvePageBlockData,
  type BlockDataMap,
  type BlockDataResolver,
  type BlockInstance,
} from '@cms/blocks'
import { computed, onMounted, ref, watch } from 'vue'
import {
  addBlock,
  availableBlockDefinitions,
  generateBlockId,
  moveBlockBy,
  removeBlockAt,
  updateBlockConfig,
  validatePageBlocks,
  type PageDocument,
  type PageDocumentRepository,
} from '../editor/page-document'
import {
  createMockPageDocumentRepository,
  DEMO_ARTICLES,
} from '../editor/mock-page-repository'

const props = withDefaults(
  defineProps<{
    pageId: string
    repository?: PageDocumentRepository
    resolver?: BlockDataResolver
  }>(),
  {
    repository: () => createMockPageDocumentRepository(),
    resolver: () => createMockBlockDataResolver({ articles: DEMO_ARTICLES }),
  },
)

const page = ref<PageDocument | null>(null)
const loading = ref(true)
const loadError = ref('')
const selectedId = ref('')
const addType = ref('')
const saving = ref(false)
const saveMessage = ref('')
const saveError = ref('')
const previewData = ref<BlockDataMap>({})
const dataError = ref('')

const blocks = computed(() => page.value?.blocks ?? [])
const available = availableBlockDefinitions(defaultBlockDefinitions)
if (available[0]) addType.value = available[0].type

const selectedIndex = computed(() =>
  blocks.value.findIndex((block) => block.id === selectedId.value),
)
const selectedBlock = computed<BlockInstance | undefined>(() =>
  selectedIndex.value >= 0 ? blocks.value[selectedIndex.value] : undefined,
)
const selectedDefinition = computed(() => {
  const block = selectedBlock.value
  return block ? defaultBlockDefinitions.get(block.type, block.schema_version) : undefined
})
const issues = computed(() => validatePageBlocks(blocks.value, defaultBlockDefinitions))
const selectedIssues = computed(() =>
  selectedBlock.value
    ? issues.value.filter((issue) => issue.blockId === selectedBlock.value?.id)
    : [],
)
const canSave = computed(() => page.value !== null && issues.value.length === 0 && !saving.value)

function blockTitle(block: BlockInstance): string {
  return (
    defaultBlockDefinitions.get(block.type, block.schema_version)?.schema.title ?? '未知区块'
  )
}

function blockIssues(blockId: string) {
  return issues.value.filter((issue) => issue.blockId === blockId)
}

async function loadPage(): Promise<void> {
  loading.value = true
  loadError.value = ''

  try {
    const loaded = await props.repository.load(props.pageId)
    if (!loaded) {
      page.value = null
      loadError.value = `未找到页面 ${props.pageId}；当前为本地 mock，M4 接 API-014 页面详情。`
      return
    }
    page.value = loaded
    selectedId.value = loaded.blocks[0]?.id ?? ''
  } catch (error) {
    loadError.value = `加载页面失败：${toMessage(error)}`
  } finally {
    loading.value = false
  }
}

onMounted(loadPage)
watch(() => props.pageId, loadPage)

// 区块变化后重新批量取数；token 防止快速编辑时旧请求覆盖新结果。
let resolveToken = 0
watch(
  () => page.value?.blocks,
  async (nextBlocks) => {
    if (!nextBlocks) {
      previewData.value = {}
      return
    }

    const token = ++resolveToken
    try {
      const data = await resolvePageBlockData(nextBlocks, defaultBlockDefinitions, props.resolver)
      if (token !== resolveToken) return
      previewData.value = data
      dataError.value = ''
    } catch (error) {
      if (token !== resolveToken) return
      previewData.value = {}
      dataError.value = `区块数据解析失败：${toMessage(error)}`
    }
  },
  { immediate: true },
)

function applyBlocks(nextBlocks: readonly BlockInstance[]): void {
  if (!page.value) return
  page.value = { ...page.value, blocks: nextBlocks }
  saveMessage.value = ''
}

function selectBlock(blockId: string): void {
  selectedId.value = blockId
}

function addSelectedBlock(): void {
  const definition = available.find((item) => item.type === addType.value)
  if (!definition) return

  const id = generateBlockId()
  applyBlocks(addBlock(blocks.value, definition, id))
  selectedId.value = id
}

function removeSelectedBlock(): void {
  const index = selectedIndex.value
  if (index < 0) return

  const next = removeBlockAt(blocks.value, index)
  applyBlocks(next)
  const fallbackIndex = Math.max(0, Math.min(index, next.length - 1))
  selectedId.value = next[fallbackIndex]?.id ?? ''
}

function moveSelected(offset: number): void {
  const index = selectedIndex.value
  if (index < 0) return
  applyBlocks(moveBlockBy(blocks.value, index, offset))
}

function updateSelectedConfig(config: Record<string, unknown>): void {
  const index = selectedIndex.value
  if (index < 0) return
  applyBlocks(updateBlockConfig(blocks.value, index, config))
}

async function savePage(): Promise<void> {
  if (!page.value || !canSave.value) return

  saving.value = true
  saveError.value = ''
  saveMessage.value = ''
  try {
    const saved = await props.repository.save(page.value)
    page.value = saved
    saveMessage.value = `已保存到本地 mock：修订 ${saved.revision}。M4 接 API-019 页面区块保存。`
  } catch (error) {
    saveError.value = `保存失败：${toMessage(error)}`
  } finally {
    saving.value = false
  }
}

function toMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
</script>

<template>
  <section class="page-editor">
    <p v-if="loading" class="notice">正在加载页面…</p>

    <p v-else-if="loadError" class="notice notice--danger" data-testid="load-error">
      {{ loadError }}
      <RouterLink to="/pages">返回页面列表</RouterLink>
    </p>

    <template v-else-if="page">
      <header class="page-editor__header">
        <div>
          <h1>{{ page.title }}</h1>
          <p class="page-editor__meta">
            {{ page.slug }} · revision {{ page.revision }} · {{ blocks.length }} 个区块
          </p>
        </div>
        <div class="page-editor__actions">
          <span v-if="issues.length > 0" class="page-editor__issues">
            {{ issues.length }} 个校验问题
          </span>
          <button
            type="button"
            class="page-editor__save"
            :disabled="!canSave"
            data-testid="save-page"
            @click="savePage"
          >
            {{ saving ? '保存中…' : '保存（本地 mock）' }}
          </button>
        </div>
      </header>

      <p v-if="saveMessage" class="notice notice--success" data-testid="save-message">
        {{ saveMessage }}
      </p>
      <p v-if="saveError" class="notice notice--danger">{{ saveError }}</p>
      <p v-if="dataError" class="notice notice--danger">{{ dataError }}</p>

      <div class="page-editor__grid">
        <aside class="page-editor__panel" aria-label="区块列表">
          <h2>区块</h2>
          <p v-if="blocks.length === 0" class="page-editor__hint">页面还没有区块。</p>

          <ol class="page-editor__blocks">
            <li
              v-for="(block, index) in blocks"
              :key="block.id"
              class="page-editor__block"
              :class="{ 'page-editor__block--active': block.id === selectedId }"
              data-testid="block-list-item"
              @click="selectBlock(block.id)"
            >
              <div class="page-editor__block-info">
                <span class="page-editor__block-title">{{ blockTitle(block) }}</span>
                <span class="page-editor__block-meta">
                  {{ block.type }}@{{ block.schema_version }}
                </span>
              </div>
              <span v-if="blockIssues(block.id).length > 0" class="page-editor__block-badge">
                !
              </span>
              <div class="page-editor__block-actions">
                <button
                  type="button"
                  :disabled="index === 0"
                  aria-label="上移区块"
                  @click.stop="selectBlock(block.id); moveSelected(-1)"
                >
                  ↑
                </button>
                <button
                  type="button"
                  :disabled="index === blocks.length - 1"
                  aria-label="下移区块"
                  @click.stop="selectBlock(block.id); moveSelected(1)"
                >
                  ↓
                </button>
                <button
                  type="button"
                  aria-label="移除区块"
                  @click.stop="selectBlock(block.id); removeSelectedBlock()"
                >
                  删除
                </button>
              </div>
            </li>
          </ol>

          <div class="page-editor__add">
            <label for="add-block-type">添加区块</label>
            <select id="add-block-type" v-model="addType">
              <option v-for="definition in available" :key="definition.type" :value="definition.type">
                {{ definition.schema.title }}（{{ definition.type }}@{{ definition.version }}）
              </option>
            </select>
            <button type="button" data-testid="add-block" @click="addSelectedBlock">添加</button>
          </div>
        </aside>

        <section class="page-editor__panel" aria-label="区块配置">
          <h2>配置</h2>
          <template v-if="selectedDefinition && selectedBlock">
            <p class="page-editor__hint">
              {{ selectedDefinition.schema.title }} · {{ selectedDefinition.type }}@{{
                selectedDefinition.version
              }}
            </p>
            <component
              :is="selectedDefinition.edit"
              :block="selectedBlock"
              :schema="selectedDefinition.schema"
              :config="selectedBlock.config"
              :data="previewData[selectedBlock.id]"
              @update:config="updateSelectedConfig"
            />
            <ul v-if="selectedIssues.length > 0" class="page-editor__issue-list">
              <li v-for="issue in selectedIssues" :key="`${issue.path}-${issue.message}`">
                {{ issue.path }}：{{ issue.message }}
              </li>
            </ul>
          </template>
          <p v-else-if="selectedBlock" class="notice notice--danger">
            未知区块 {{ selectedBlock.type }}@{{ selectedBlock.schema_version }}，无法配置；可移除后重新添加。
          </p>
          <p v-else class="page-editor__hint">选择左侧区块以编辑配置。</p>
        </section>

        <section class="page-editor__panel page-editor__preview" aria-label="页面预览">
          <h2>预览</h2>
          <p class="page-editor__hint">预览使用区块 View 渲染；动态数据来自 mock resolver。</p>
          <div class="page-editor__preview-frame" data-testid="page-preview">
            <BlockRenderer
              v-for="block in blocks"
              :key="block.id"
              :block="block"
              :definitions="defaultBlockDefinitions"
              :data="previewData"
              mode="admin"
            />
            <p v-if="blocks.length === 0" class="page-editor__hint">添加区块后在此预览。</p>
          </div>
        </section>
      </div>
    </template>
  </section>
</template>

<style scoped>
.page-editor {
  max-width: 1440px;
}

.page-editor__header {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--cms-space-3);
  margin-bottom: var(--cms-space-4);
}

.page-editor__header h1 {
  margin: 0 0 var(--cms-space-1);
  font-size: var(--cms-font-size-xl);
}

.page-editor__meta {
  margin: 0;
  color: var(--cms-color-text-muted);
  font-size: var(--cms-font-size-sm);
}

.page-editor__actions {
  display: flex;
  align-items: center;
  gap: var(--cms-space-3);
}

.page-editor__issues {
  color: var(--cms-color-danger);
  font-size: var(--cms-font-size-sm);
}

.page-editor__save {
  padding: var(--cms-space-2) var(--cms-space-4);
  border: 0;
  border-radius: var(--cms-radius-sm);
  background: var(--cms-color-primary);
  color: var(--cms-color-primary-contrast);
  font: inherit;
  font-weight: 600;
  cursor: pointer;
}

.page-editor__save:disabled {
  cursor: not-allowed;
  opacity: 0.5;
}

.page-editor__grid {
  display: grid;
  grid-template-columns: minmax(220px, 280px) minmax(300px, 420px) minmax(0, 1fr);
  gap: var(--cms-space-4);
  align-items: start;
}

.page-editor__panel {
  padding: var(--cms-space-4);
  border: 1px solid var(--cms-color-border);
  border-radius: var(--cms-radius-md);
  background: var(--cms-color-surface);
}

.page-editor__panel h2 {
  margin: 0 0 var(--cms-space-3);
  font-size: var(--cms-font-size-md);
}

.page-editor__hint {
  margin: 0 0 var(--cms-space-2);
  color: var(--cms-color-text-muted);
  font-size: var(--cms-font-size-sm);
}

.page-editor__blocks {
  display: grid;
  gap: var(--cms-space-2);
  margin: 0 0 var(--cms-space-3);
  padding: 0;
  list-style: none;
}

.page-editor__block {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--cms-space-2);
  padding: var(--cms-space-2);
  border: 1px solid var(--cms-color-border);
  border-radius: var(--cms-radius-sm);
  cursor: pointer;
}

.page-editor__block--active {
  border-color: var(--cms-color-primary);
  box-shadow: 0 0 0 1px var(--cms-color-primary);
}

.page-editor__block-info {
  display: grid;
  min-width: 0;
  flex: 1;
}

.page-editor__block-title {
  font-weight: 600;
}

.page-editor__block-meta {
  color: var(--cms-color-text-muted);
  font-size: var(--cms-font-size-sm);
}

.page-editor__block-badge {
  padding: 0 6px;
  border-radius: var(--cms-radius-full);
  background: var(--cms-color-danger);
  color: #fff;
  font-size: var(--cms-font-size-sm);
}

.page-editor__block-actions {
  display: flex;
  gap: var(--cms-space-1);
  width: 100%;
}

.page-editor__block-actions button,
.page-editor__add button {
  padding: var(--cms-space-1) var(--cms-space-2);
  border: 1px solid var(--cms-color-border);
  border-radius: var(--cms-radius-sm);
  background: var(--cms-color-surface);
  font: inherit;
  font-size: var(--cms-font-size-sm);
  cursor: pointer;
}

.page-editor__block-actions button:disabled {
  cursor: not-allowed;
  opacity: 0.4;
}

.page-editor__add {
  display: grid;
  gap: var(--cms-space-1);
  font-size: var(--cms-font-size-sm);
}

.page-editor__add select {
  padding: var(--cms-space-2);
  border: 1px solid var(--cms-color-border);
  border-radius: var(--cms-radius-sm);
  font: inherit;
}

.page-editor__add button {
  justify-self: start;
  color: var(--cms-color-primary);
}

.page-editor__issue-list {
  margin: var(--cms-space-3) 0 0;
  padding-left: var(--cms-space-4);
  color: var(--cms-color-danger);
  font-size: var(--cms-font-size-sm);
}

.page-editor__preview {
  min-width: 0;
}

.page-editor__preview-frame {
  overflow: hidden;
  border: 1px dashed var(--cms-color-border);
  border-radius: var(--cms-radius-sm);
  background: var(--cms-color-surface);
}

@media (max-width: 1200px) {
  .page-editor__grid {
    grid-template-columns: minmax(220px, 280px) minmax(0, 1fr);
  }

  .page-editor__preview {
    grid-column: 1 / -1;
  }
}

@media (max-width: 720px) {
  .page-editor__grid {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>

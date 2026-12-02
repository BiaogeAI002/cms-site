<script setup lang="ts">
import {
  BlockRenderer,
  MAX_BLOCK_DEPTH,
  createMockBlockDataResolver,
  createMockMediaResolver,
  defaultBlockDefinitions,
  resolvePageBlockData,
  type BlockDataMap,
  type BlockDataResolver,
  type BlockDefinition,
  type BlockDefinitionRegistry,
  type BlockInstance,
  type BlockMediaResolver,
  type BlockSchema,
  type BlockSlotSchema,
} from '@cms/blocks'
import { computed, onMounted, ref, watch } from 'vue'
import {
  addBlock,
  addBlockToSlot,
  availableBlockDefinitions,
  availableSlotDefinitions,
  findBlockById,
  findBlockDepth,
  findBlockSlot,
  generateBlockId,
  moveBlockBy,
  removeBlockById,
  sanitizePageDocument,
  switchBlockDefinition,
  updateBlockById,
  validatePageBlocks,
  type PageDocument,
  type PageDocumentRepository,
} from '../editor/page-document'
import {
  createMockPageDocumentRepository,
  DEMO_ARTICLES,
} from '../editor/mock-page-repository'
import {
  bundledBlockSchemaProvider,
  type BlockSchemaProvider,
} from '../editor/schema-provider'
import { useUnsavedChangesGuard } from '../editor/use-unsaved-changes'

interface SlotView {
  schema: BlockSlotSchema
  children: readonly BlockInstance[]
}

const props = withDefaults(
  defineProps<{
    pageId: string
    repository?: PageDocumentRepository
    resolver?: BlockDataResolver
    schemaProvider?: BlockSchemaProvider
    mediaResolver?: BlockMediaResolver
    definitions?: BlockDefinitionRegistry
  }>(),
  {
    repository: () => createMockPageDocumentRepository(),
    resolver: () => createMockBlockDataResolver({ articles: DEMO_ARTICLES }),
    schemaProvider: () => bundledBlockSchemaProvider,
    mediaResolver: () => createMockMediaResolver({ 'media-hero': '/media/placeholder.svg' }),
    definitions: () => defaultBlockDefinitions,
  },
)

const page = ref<PageDocument | null>(null)
const loading = ref(true)
const loadError = ref('')
const loadWarning = ref('')
const storageIssues = ref<readonly string[]>([])
const selectedId = ref('')
const addType = ref('')
const saving = ref(false)
const saveMessage = ref('')
const saveError = ref('')
const previewData = ref<BlockDataMap>({})
const dataError = ref('')
const baselineSnapshot = ref('')

const schemaSource = ref(bundledBlockSchemaProvider.name)
const serverSchemas = ref<ReadonlyMap<string, BlockSchema>>(new Map())
const schemaWarnings = ref<readonly string[]>([])
const switchTargetKey = ref('')
const switchNotice = ref('')
const slotAddTypes = ref<Record<string, string>>({})
const slotError = ref('')

const blocks = computed(() => page.value?.blocks ?? [])
const available = availableBlockDefinitions(props.definitions)
if (available[0]) addType.value = available[0].type

// 脏状态比较加载/保存时的区块快照；改回原顺序也视为未修改。
const currentSnapshot = computed(() => JSON.stringify(blocks.value))
const isDirty = computed(
  () =>
    page.value !== null &&
    baselineSnapshot.value.length > 0 &&
    currentSnapshot.value !== baselineSnapshot.value,
)
useUnsavedChangesGuard(() => isDirty.value)

const selectedBlock = computed<BlockInstance | undefined>(() =>
  selectedId.value ? findBlockById(blocks.value, selectedId.value) : undefined,
)
const selectedIndex = computed(() =>
  blocks.value.findIndex((block) => block.id === selectedId.value),
)
const selectedIsTopLevel = computed(() => selectedIndex.value >= 0)
const selectedDefinition = computed(() => {
  const block = selectedBlock.value
  return block ? props.definitions.get(block.type, block.schema_version) : undefined
})
const selectedSchema = computed<BlockSchema | undefined>(() => {
  const block = selectedBlock.value
  const definition = selectedDefinition.value
  if (!block || !definition) return undefined
  return serverSchemas.value.get(`${block.type}@${block.schema_version}`) ?? definition.schema
})
const issues = computed(() =>
  validatePageBlocks(blocks.value, props.definitions, serverSchemas.value),
)
const selectedIssues = computed(() =>
  selectedBlock.value
    ? issues.value.filter((issue) => issue.blockId === selectedBlock.value?.id)
    : [],
)
const canSave = computed(() => page.value !== null && issues.value.length === 0 && !saving.value)

const selectedParentSlot = computed(() =>
  selectedBlock.value
    ? findBlockSlot(blocks.value, selectedBlock.value.id, props.definitions)
    : undefined,
)

// 新建/切换目标只列非 deprecated 版本；当前区块若本身是 deprecated，只额外保留
// 它自己的版本用于展示。嵌套区块还要受父槽位 allowed_types 限制（AC-008）。
const switchTargetOptions = computed(() => {
  const candidates = new Map<string, BlockDefinition>()
  const allowed = selectedParentSlot.value?.allowedTypes

  for (const definition of props.definitions.list({ includeDeprecated: false })) {
    if (allowed && allowed.length > 0 && !allowed.includes(definition.type)) continue
    candidates.set(`${definition.type}@${definition.version}`, definition)
  }

  const current = selectedDefinition.value
  if (current?.schema.deprecated) {
    candidates.set(`${current.type}@${current.version}`, current)
  }

  return [...candidates.values()]
    .map((definition) => ({
      key: `${definition.type}@${definition.version}`,
      label: `${definition.schema.title}（${definition.type}@${definition.version}${
        definition.schema.deprecated ? ' · deprecated' : ''
      }）`,
    }))
    .sort((left, right) => left.key.localeCompare(right.key))
})

const selectedSlotEntries = computed<SlotView[]>(() => {
  const schema = selectedSchema.value
  const block = selectedBlock.value
  if (!schema || !block) return []
  return schema.slots.map((slotSchema) => ({
    schema: slotSchema,
    children: block.slots[slotSchema.name] ?? [],
  }))
})

function blockTitle(block: BlockInstance): string {
  return props.definitions.get(block.type, block.schema_version)?.schema.title ?? '未知区块'
}

function blockIssues(blockId: string) {
  return issues.value.filter((issue) => issue.blockId === blockId)
}

async function loadPage(): Promise<void> {
  loading.value = true
  loadError.value = ''
  loadWarning.value = ''
  storageIssues.value = []
  switchNotice.value = ''

  try {
    const loaded = await props.repository.load(props.pageId)
    if (!loaded) {
      page.value = null
      loadError.value = `未找到页面 ${props.pageId}；当前为本地 mock，M4 接 API-014 页面详情。`
      return
    }

    const { page: sanitized, discarded } = sanitizePageDocument(loaded)
    if (!sanitized) {
      page.value = null
      loadError.value = '页面数据结构损坏，无法打开；可重置本地 mock 数据后重试。'
      storageIssues.value = [...(props.repository.getIssues?.() ?? [])]
      return
    }

    page.value = sanitized
    baselineSnapshot.value = JSON.stringify(sanitized.blocks)
    selectedId.value = sanitized.blocks[0]?.id ?? ''
    const warnings = [...(props.repository.getIssues?.() ?? [])]
    if (discarded > 0) {
      warnings.push(`页面中有 ${discarded} 个损坏区块已忽略，其余区块仍可编辑。`)
    }
    storageIssues.value = warnings
    if (warnings.length > 0) {
      loadWarning.value = '本地 mock 数据存在结构问题，已做容错处理。'
    }
  } catch (error) {
    loadError.value = `加载页面失败：${toMessage(error)}`
  } finally {
    loading.value = false
  }
}

async function loadSchemas(): Promise<void> {
  try {
    const schemas = await props.schemaProvider.loadAll()
    const overrides = new Map<string, BlockSchema>()
    const warnings: string[] = []
    for (const schema of schemas) {
      const key = `${schema.type}@${schema.schema_version}`
      if (props.definitions.has(schema.type, schema.schema_version)) {
        overrides.set(key, schema)
      } else {
        warnings.push(`服务端 schema ${key} 在前端没有对应 View/Edit，已忽略。`)
      }
    }
    serverSchemas.value = overrides
    schemaWarnings.value = warnings
    schemaSource.value = props.schemaProvider.name
  } catch (error) {
    serverSchemas.value = new Map()
    schemaWarnings.value = [`区块 schema 加载失败，已回退到随包 schema：${toMessage(error)}`]
    schemaSource.value = 'bundled'
  }
}

async function resetStorage(): Promise<void> {
  if (!props.repository.reset) return
  try {
    await props.repository.reset(props.pageId)
    await loadPage()
    saveMessage.value = '已重置本地 mock 数据。'
  } catch (error) {
    saveError.value = `重置失败：${toMessage(error)}`
  }
}

onMounted(() => {
  void loadPage()
  void loadSchemas()
})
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
      const data = await resolvePageBlockData(nextBlocks, props.definitions, props.resolver)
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

// 切换选中区块时同步“切换类型/版本”下拉到当前版本。
watch(
  () => selectedBlock.value?.id,
  () => {
    const block = selectedBlock.value
    if (block) switchTargetKey.value = `${block.type}@${block.schema_version}`
    switchNotice.value = ''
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
  switchNotice.value = ''
  slotError.value = ''
}

function addSelectedBlock(): void {
  const definition = available.find((item) => item.type === addType.value)
  if (!definition) return

  const id = generateBlockId()
  applyBlocks(addBlock(blocks.value, definition, id))
  selectedId.value = id
}

function removeSelectedBlock(): void {
  const block = selectedBlock.value
  if (!block) return

  const next = removeBlockById(blocks.value, block.id)
  applyBlocks(next)
  selectedId.value = next[Math.max(0, Math.min(selectedIndex.value, next.length - 1))]?.id ?? ''
}

function moveSelected(offset: number): void {
  const index = selectedIndex.value
  if (index < 0) return
  applyBlocks(moveBlockBy(blocks.value, index, offset))
}

function updateSelectedConfig(config: Record<string, unknown>): void {
  const block = selectedBlock.value
  if (!block) return
  applyBlocks(
    updateBlockById(blocks.value, block.id, (current) => ({ ...current, config: { ...config } })),
  )
}

function switchSelectedBlock(): void {
  const block = selectedBlock.value
  if (!block) return

  const targetKey = switchTargetKey.value
  if (!targetKey) return
  const separator = targetKey.lastIndexOf('@')
  if (separator <= 0) return
  const type = targetKey.slice(0, separator)
  const version = targetKey.slice(separator + 1)
  const target = props.definitions.get(type, version)
  if (!target) return
  if (target.type === block.type && target.version === block.schema_version) return

  const result = switchBlockDefinition(block, target)
  applyBlocks(updateBlockById(blocks.value, block.id, () => result.block))
  switchNotice.value = `已切换为 ${type}@${version}；丢弃 config 字段：${
    result.droppedConfigKeys.join('、') || '无'
  }；丢弃槽位：${result.droppedSlotNames.join('、') || '无'}${
    result.droppedConfigKeys.length > 0 || result.droppedSlotNames.length > 0
      ? '。请检查配置后保存。'
      : '。'
  }`
}

function slotOptions(entry: SlotView) {
  return availableSlotDefinitions(entry.schema, props.definitions)
}

function slotTypeValue(entry: SlotView): string {
  return slotAddTypes.value[entry.schema.name] ?? slotOptions(entry)[0]?.type ?? ''
}

function setSlotType(slotName: string, event: Event): void {
  const target = event.target
  if (target instanceof HTMLSelectElement) {
    slotAddTypes.value = { ...slotAddTypes.value, [slotName]: target.value }
  }
}

function addSlotChild(entry: SlotView): void {
  const parent = selectedBlock.value
  if (!parent) return

  const depth = findBlockDepth(blocks.value, parent.id) ?? 0
  if (depth >= MAX_BLOCK_DEPTH) {
    slotError.value = `槽位嵌套已达到上限 ${MAX_BLOCK_DEPTH} 层，不能再添加子区块。`
    return
  }

  const definition = slotOptions(entry).find((item) => item.type === slotTypeValue(entry))
  if (!definition) return

  const id = generateBlockId()
  applyBlocks(addBlockToSlot(blocks.value, parent.id, entry.schema.name, definition, id))
  selectedId.value = id
  slotError.value = ''
}

function removeSlotChild(childId: string): void {
  applyBlocks(removeBlockById(blocks.value, childId))
}

async function savePage(): Promise<void> {
  if (!page.value || !canSave.value) return

  saving.value = true
  saveError.value = ''
  saveMessage.value = ''
  try {
    const saved = await props.repository.save(page.value)
    page.value = saved
    baselineSnapshot.value = JSON.stringify(saved.blocks)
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

    <template v-else-if="loadError">
      <p class="notice notice--danger" data-testid="load-error">
        {{ loadError }}
        <RouterLink to="/pages">返回页面列表</RouterLink>
      </p>
      <ul v-if="storageIssues.length > 0" class="notice notice--danger" data-testid="storage-issues">
        <li v-for="issue in storageIssues" :key="issue">{{ issue }}</li>
        <li v-if="repository.reset">
          <button type="button" class="page-editor__reset" data-testid="reset-storage" @click="resetStorage">
            重置本地 mock 数据
          </button>
        </li>
      </ul>
    </template>

    <template v-else-if="page">
      <header class="page-editor__header">
        <div>
          <h1>{{ page.title }}</h1>
          <p class="page-editor__meta">
            {{ page.slug }} · revision {{ page.revision }} · {{ blocks.length }} 个区块
          </p>
        </div>
        <div class="page-editor__actions">
          <span v-if="isDirty" class="page-editor__dirty" data-testid="dirty-indicator">
            未保存
          </span>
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

      <p v-if="loadWarning" class="notice notice--danger" data-testid="load-warning">
        {{ loadWarning }}
      </p>
      <ul v-if="storageIssues.length > 0" class="notice notice--danger" data-testid="storage-issues">
        <li v-for="issue in storageIssues" :key="issue">{{ issue }}</li>
        <li v-if="repository.reset">
          <button type="button" class="page-editor__reset" data-testid="reset-storage" @click="resetStorage">
            重置本地 mock 数据
          </button>
        </li>
      </ul>
      <p v-if="saveMessage" class="notice notice--success" data-testid="save-message">
        {{ saveMessage }}
      </p>
      <p v-if="saveError" class="notice notice--danger">{{ saveError }}</p>
      <p v-if="dataError" class="notice notice--danger">{{ dataError }}</p>
      <p class="page-editor__schema-source" data-testid="schema-source">
        区块 schema：{{ schemaSource }}（{{ serverSchemas.size }} 条覆盖；M4 接 API-044/045）
      </p>
      <p v-for="warning in schemaWarnings" :key="warning" class="notice notice--danger" data-testid="schema-warning">
        {{ warning }}
      </p>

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
              role="button"
              tabindex="0"
              @click="selectBlock(block.id)"
              @keydown.enter.prevent="selectBlock(block.id)"
              @keydown.space.prevent="selectBlock(block.id)"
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
          <template v-if="selectedDefinition && selectedBlock && selectedSchema">
            <p class="page-editor__hint">
              {{ selectedDefinition.schema.title }} · {{ selectedDefinition.type }}@{{
                selectedDefinition.version
              }}
              <span v-if="!selectedIsTopLevel">（槽位子区块）</span>
            </p>

            <div class="page-editor__switch">
              <label for="switch-target">切换类型/版本</label>
              <select id="switch-target" v-model="switchTargetKey" data-testid="switch-target">
                <option v-for="option in switchTargetOptions" :key="option.key" :value="option.key">
                  {{ option.label }}
                </option>
              </select>
              <button type="button" data-testid="switch-block" @click="switchSelectedBlock">
                切换
              </button>
            </div>
            <p v-if="switchNotice" class="page-editor__switch-notice" data-testid="switch-notice">
              {{ switchNotice }}
            </p>

            <component
              :is="selectedDefinition.edit"
              :block="selectedBlock"
              :schema="selectedSchema"
              :config="selectedBlock.config"
              :data="previewData[selectedBlock.id]"
              @update:config="updateSelectedConfig"
            />
            <ul v-if="selectedIssues.length > 0" class="page-editor__issue-list">
              <li v-for="issue in selectedIssues" :key="`${issue.path}-${issue.message}`">
                {{ issue.path }}：{{ issue.message }}
              </li>
            </ul>

            <section v-if="selectedSlotEntries.length > 0" class="page-editor__slots" data-testid="slot-editor">
              <h3>槽位</h3>
              <div
                v-for="entry in selectedSlotEntries"
                :key="entry.schema.name"
                class="page-editor__slot"
                data-testid="slot-section"
              >
                <h4>
                  {{ entry.schema.name }}
                  <small>{{ entry.schema.description }}</small>
                </h4>
                <ul v-if="entry.children.length > 0" class="page-editor__slot-children">
                  <li
                    v-for="child in entry.children"
                    :key="child.id"
                    data-testid="slot-child-item"
                  >
                    <span>{{ blockTitle(child) }} · {{ child.type }}@{{ child.schema_version }}</span>
                    <button type="button" @click="selectBlock(child.id)">编辑</button>
                    <button type="button" data-testid="slot-remove" @click="removeSlotChild(child.id)">
                      移除
                    </button>
                  </li>
                </ul>
                <p v-else class="page-editor__hint">槽位为空。</p>

                <div v-if="slotOptions(entry).length > 0" class="page-editor__slot-add">
                  <select
                    :value="slotTypeValue(entry)"
                    :aria-label="`${entry.schema.name} 新增区块类型`"
                    @change="setSlotType(entry.schema.name, $event)"
                  >
                    <option
                      v-for="definition in slotOptions(entry)"
                      :key="definition.type"
                      :value="definition.type"
                    >
                      {{ definition.schema.title }}（{{ definition.type }}@{{ definition.version }}）
                    </option>
                  </select>
                  <button type="button" data-testid="slot-add" @click="addSlotChild(entry)">
                    添加子区块
                  </button>
                </div>
                <p v-else class="page-editor__hint">
                  当前槽位没有可新增的非 deprecated 区块类型；已有子区块可查看、编辑或移除。
                </p>
              </div>
              <p v-if="slotError" class="page-editor__error" data-testid="slot-error">{{ slotError }}</p>
            </section>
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
              :definitions="definitions"
              :data="previewData"
              :media-resolver="mediaResolver"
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

.page-editor__dirty {
  padding: 2px 8px;
  border-radius: var(--cms-radius-full);
  background: var(--cms-color-bg);
  color: var(--cms-color-danger);
  font-size: var(--cms-font-size-sm);
  font-weight: 600;
}

.page-editor__issues,
.page-editor__error {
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

.page-editor__schema-source {
  margin: 0 0 var(--cms-space-3);
  color: var(--cms-color-text-muted);
  font-size: var(--cms-font-size-sm);
}

.page-editor__reset {
  margin-top: var(--cms-space-2);
  padding: var(--cms-space-1) var(--cms-space-3);
  border: 1px solid var(--cms-color-danger);
  border-radius: var(--cms-radius-sm);
  background: var(--cms-color-surface);
  color: var(--cms-color-danger);
  font: inherit;
  cursor: pointer;
}

.page-editor__grid {
  display: grid;
  grid-template-columns: minmax(220px, 280px) minmax(300px, 440px) minmax(0, 1fr);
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

.page-editor__block:focus-visible {
  outline: 2px solid var(--cms-color-focus);
  outline-offset: 2px;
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
.page-editor__add button,
.page-editor__switch button,
.page-editor__slot-add button,
.page-editor__slot-children button {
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

.page-editor__add,
.page-editor__switch,
.page-editor__slot-add {
  display: grid;
  gap: var(--cms-space-1);
  font-size: var(--cms-font-size-sm);
}

.page-editor__add select,
.page-editor__switch select,
.page-editor__slot-add select {
  padding: var(--cms-space-2);
  border: 1px solid var(--cms-color-border);
  border-radius: var(--cms-radius-sm);
  font: inherit;
}

.page-editor__add button,
.page-editor__switch button,
.page-editor__slot-add button {
  justify-self: start;
  color: var(--cms-color-primary);
}

.page-editor__switch {
  margin-bottom: var(--cms-space-3);
}

.page-editor__switch-notice {
  margin: 0 0 var(--cms-space-3);
  padding: var(--cms-space-2);
  border-left: 3px solid var(--cms-color-primary);
  background: var(--cms-color-bg);
  font-size: var(--cms-font-size-sm);
}

.page-editor__issue-list {
  margin: var(--cms-space-3) 0 0;
  padding-left: var(--cms-space-4);
  color: var(--cms-color-danger);
  font-size: var(--cms-font-size-sm);
}

.page-editor__slots {
  margin-top: var(--cms-space-4);
  padding-top: var(--cms-space-3);
  border-top: 1px solid var(--cms-color-border);
}

.page-editor__slots h3 {
  margin: 0 0 var(--cms-space-2);
  font-size: var(--cms-font-size-md);
}

.page-editor__slot {
  margin-bottom: var(--cms-space-3);
  padding: var(--cms-space-2);
  border: 1px dashed var(--cms-color-border);
  border-radius: var(--cms-radius-sm);
}

.page-editor__slot h4 {
  display: flex;
  flex-wrap: wrap;
  gap: var(--cms-space-2);
  margin: 0 0 var(--cms-space-2);
  font-size: var(--cms-font-size-sm);
}

.page-editor__slot h4 small {
  color: var(--cms-color-text-muted);
  font-weight: 400;
}

.page-editor__slot-children {
  display: grid;
  gap: var(--cms-space-1);
  margin: 0 0 var(--cms-space-2);
  padding: 0;
  list-style: none;
}

.page-editor__slot-children li {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--cms-space-2);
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

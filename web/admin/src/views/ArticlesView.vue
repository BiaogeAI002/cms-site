<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { RouterLink } from 'vue-router'
import {
  CONTENT_STATUSES,
  CONTENT_STATUS_LABELS,
  type ArticleList,
  type ArticleSummary,
  type Channel,
  type ContentStatus,
} from '../content/article'
import type { ContentCatalogRepository, SiteOption } from '../content/catalog'
import { getMockArticleRepository, getMockCatalogRepository } from '../content/demo-content'
import { errorMessage } from '../content/errors'
import type { ArticleRepository } from '../content/mock-article-repository'

const props = withDefaults(
  defineProps<{
    articleRepository?: ArticleRepository
    catalogRepository?: ContentCatalogRepository
  }>(),
  {
    articleRepository: () => getMockArticleRepository(),
    catalogRepository: () => getMockCatalogRepository(),
  },
)

const sites = ref<readonly SiteOption[]>([])
const channels = ref<readonly Channel[]>([])
const selectedSiteId = ref('')
const selectedChannelId = ref('')
const selectedStatus = ref('')
const page = ref(1)
const pageSize = ref(20)
const items = ref<readonly ArticleSummary[]>([])
const pagination = ref<ArticleList['pagination']>({
  page: 1,
  page_size: 20,
  total: 0,
  total_pages: 0,
})
const loading = ref(true)
const catalogError = ref('')
const listError = ref('')

const channelNames = computed(
  () => new Map(channels.value.map((channel) => [channel.id, channel.name])),
)
const currentSiteName = computed(
  () => sites.value.find((site) => site.id === selectedSiteId.value)?.name ?? '当前站点',
)
const pageCount = computed(() => Math.max(pagination.value.total_pages, 1))
let loadToken = 0

async function loadCatalog(): Promise<void> {
  catalogError.value = ''
  try {
    const [siteList, channelList] = await Promise.all([
      props.catalogRepository.listSites(),
      props.catalogRepository.listChannels(),
    ])
    sites.value = siteList
    channels.value = channelList
    if (!selectedSiteId.value && siteList[0]) selectedSiteId.value = siteList[0].id
  } catch (error) {
    catalogError.value = `站点/频道加载失败：${errorMessage(error)}`
  }
}

/**
 * 状态、频道、站点与分页参数按契约 API-025 发送；站点筛选是 M2 mock 的本地扩展，
 * 真实接口由会话决定站点，M4 接入时保留单站点选择并移除 site_id 参数。
 */
async function loadArticles(): Promise<void> {
  const token = ++loadToken
  loading.value = true
  listError.value = ''
  try {
    const result = await props.articleRepository.list({
      site_id: selectedSiteId.value || undefined,
      channel_id: selectedChannelId.value || undefined,
      status: (selectedStatus.value || undefined) as ContentStatus | undefined,
      page: page.value,
      page_size: pageSize.value,
    })
    if (token !== loadToken) return
    items.value = result.items
    pagination.value = result.pagination
    page.value = result.pagination.page
  } catch (error) {
    if (token !== loadToken) return
    items.value = []
    listError.value = `文章列表加载失败：${errorMessage(error)}`
  } finally {
    if (token === loadToken) loading.value = false
  }
}

onMounted(async () => {
  await loadCatalog()
  await loadArticles()
})

function applyFilters(): void {
  page.value = 1
  void loadArticles()
}

function changePage(next: number): void {
  if (next < 1 || next > pagination.value.total_pages) return
  page.value = next
  void loadArticles()
}

function changePageSize(event: Event): void {
  const target = event.target
  if (!(target instanceof HTMLSelectElement)) return
  pageSize.value = Number(target.value)
  page.value = 1
  void loadArticles()
}

function channelName(channelId: string): string {
  return channelNames.value.get(channelId) ?? '未知频道'
}
</script>

<template>
  <section class="articles">
    <header class="page__header">
      <div>
        <h1>文章</h1>
        <p>
          站点：{{ currentSiteName }} · 支持频道/状态筛选与分页；编辑器走本地 mock，
          M4 接 API-025~030。
        </p>
      </div>
      <RouterLink class="articles__create" to="/articles/new">新建文章</RouterLink>
    </header>

    <p v-if="catalogError" class="notice notice--danger" data-testid="catalog-error">
      {{ catalogError }}
    </p>

    <form class="articles__filters" aria-label="文章筛选" @submit.prevent="applyFilters">
      <label>
        <span>站点</span>
        <select v-model="selectedSiteId" data-testid="filter-site" @change="applyFilters">
          <option v-if="sites.length === 0" value="">当前站点</option>
          <option v-for="site in sites" :key="site.id" :value="site.id">{{ site.name }}</option>
        </select>
      </label>
      <label>
        <span>频道</span>
        <select v-model="selectedChannelId" data-testid="filter-channel" @change="applyFilters">
          <option value="">全部频道</option>
          <option v-for="channel in channels" :key="channel.id" :value="channel.id">
            {{ channel.name }}
          </option>
        </select>
      </label>
      <label>
        <span>状态</span>
        <select v-model="selectedStatus" data-testid="filter-status" @change="applyFilters">
          <option value="">全部状态</option>
          <option v-for="status in CONTENT_STATUSES" :key="status" :value="status">
            {{ CONTENT_STATUS_LABELS[status] }}
          </option>
        </select>
      </label>
      <label>
        <span>每页</span>
        <select :value="pageSize" data-testid="page-size" @change="changePageSize">
          <option :value="10">10</option>
          <option :value="20">20</option>
          <option :value="50">50</option>
        </select>
      </label>
    </form>

    <p v-if="loading" class="notice">正在加载文章…</p>
    <p v-else-if="listError" class="notice notice--danger" data-testid="list-error">
      {{ listError }}
      <button type="button" data-testid="retry-list" @click="loadArticles">重试</button>
    </p>
    <p v-else-if="items.length === 0" class="notice" data-testid="empty-list">
      当前筛选条件下没有文章。
    </p>

    <table v-else class="articles__table" data-testid="article-table">
      <thead>
        <tr>
          <th scope="col">标题</th>
          <th scope="col">频道</th>
          <th scope="col">状态</th>
          <th scope="col">标签</th>
          <th scope="col">修订</th>
          <th scope="col">更新时间</th>
          <th scope="col">操作</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="article in items" :key="article.id" data-testid="article-row">
          <td>
            <span class="articles__title">{{ article.title }}</span>
            <span class="articles__slug">{{ article.path }}</span>
          </td>
          <td>{{ channelName(article.channel_id) }}</td>
          <td>
            <span class="articles__status" :class="`articles__status--${article.status}`">
              {{ CONTENT_STATUS_LABELS[article.status] }}
            </span>
          </td>
          <td>{{ article.tags.map((tag) => tag.name).join('、') || '—' }}</td>
          <td>{{ article.revision }}</td>
          <td>{{ article.updated_at.slice(0, 10) }}</td>
          <td>
            <RouterLink :to="`/articles/${article.id}/edit`" data-testid="edit-article">
              编辑
            </RouterLink>
          </td>
        </tr>
      </tbody>
    </table>

    <footer v-if="!loading && !listError" class="articles__pagination">
      <button
        type="button"
        :disabled="pagination.page <= 1"
        data-testid="prev-page"
        @click="changePage(pagination.page - 1)"
      >
        上一页
      </button>
      <span data-testid="page-info">
        第 {{ pagination.page }} / {{ pageCount }} 页 · 共 {{ pagination.total }} 篇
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
.articles {
  max-width: 1200px;
}

.articles__create {
  display: inline-block;
  padding: var(--cms-space-2) var(--cms-space-4);
  border-radius: var(--cms-radius-sm);
  background: var(--cms-color-primary);
  color: var(--cms-color-primary-contrast);
  font-weight: 600;
  text-decoration: none;
}

.articles__filters {
  display: flex;
  flex-wrap: wrap;
  gap: var(--cms-space-3);
  margin-bottom: var(--cms-space-4);
  padding: var(--cms-space-3);
  border: 1px solid var(--cms-color-border);
  border-radius: var(--cms-radius-md);
  background: var(--cms-color-surface);
}

.articles__filters label {
  display: grid;
  gap: var(--cms-space-1);
  font-size: var(--cms-font-size-sm);
}

.articles__filters select {
  padding: var(--cms-space-2);
  border: 1px solid var(--cms-color-border);
  border-radius: var(--cms-radius-sm);
  font: inherit;
}

.articles__table {
  width: 100%;
  border-collapse: collapse;
  background: var(--cms-color-surface);
  font-size: var(--cms-font-size-sm);
}

.articles__table th,
.articles__table td {
  padding: var(--cms-space-2);
  border-bottom: 1px solid var(--cms-color-border);
  text-align: left;
  vertical-align: top;
}

.articles__table th {
  background: var(--cms-color-bg);
  font-size: var(--cms-font-size-sm);
}

.articles__title {
  display: block;
  font-weight: 600;
}

.articles__slug {
  color: var(--cms-color-text-muted);
}

.articles__status {
  padding: 2px 8px;
  border-radius: var(--cms-radius-full);
  background: var(--cms-color-bg);
  white-space: nowrap;
}

.articles__status--pending_review {
  color: #b45309;
}

.articles__status--approved,
.articles__status--published {
  color: #047857;
}

.articles__status--offline {
  color: var(--cms-color-danger);
}

.articles__pagination {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--cms-space-3);
  margin-top: var(--cms-space-4);
}

.articles__pagination button,
.articles__pagination button + span {
  font: inherit;
}

.articles__pagination button {
  padding: var(--cms-space-1) var(--cms-space-3);
  border: 1px solid var(--cms-color-border);
  border-radius: var(--cms-radius-sm);
  background: var(--cms-color-surface);
  cursor: pointer;
}

.articles__pagination button:disabled {
  cursor: not-allowed;
  opacity: 0.4;
}

@media (max-width: 720px) {
  .articles__table {
    display: block;
    overflow-x: auto;
  }
}
</style>

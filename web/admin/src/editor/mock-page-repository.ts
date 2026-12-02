import { defaultBlockDefinitions, isRecord, type BlockInstance } from '@cms/blocks'
import {
  cloneJson,
  createBlockInstance,
  sanitizePageDocument,
  type PageDocument,
  type PageDocumentRepository,
} from './page-document'

export const DEMO_PAGE_ID = 'page-home'
const DEFAULT_STORAGE_KEY = 'cms.m2.mock-pages.v1'

/** 列表区块的 mock 数据集；M4 换成公开 API 的文章列表响应。 */
export const DEMO_ARTICLES = [
  {
    title: '区块化内容运营的五个实践',
    description: '从页面装配、版本管理到发布快照，梳理可复用的落地方式。',
    href: '/articles/blocks-practice',
  },
  {
    title: '企业官网改版：从模板到组件',
    description: '用受约束的区块协议替代一次性页面开发。',
    href: '/articles/rebuild-with-blocks',
  },
  {
    title: '内容发布的可回滚设计',
    description: '发布批次、快照与回滚指针如何配合。',
    href: '/articles/rollback-design',
  },
] as const

export interface MockPageRepositoryOptions {
  readonly storageKey?: string
  readonly persist?: boolean
}

function makeBlock(
  type: string,
  version: string,
  id: string,
  config: Readonly<Record<string, unknown>>,
): BlockInstance {
  const definition = defaultBlockDefinitions.get(type, version)
  if (!definition) throw new Error(`缺少区块定义 ${type}@${version}`)
  const instance = createBlockInstance(definition, id)
  return { ...instance, config: { ...instance.config, ...config } }
}

/** M2 演示页面：覆盖六种区块中的导航、首屏、富文本、图片、列表与页脚。 */
export function createDemoPageDocument(): PageDocument {
  return {
    id: DEMO_PAGE_ID,
    title: '企业官网首页',
    slug: 'home',
    revision: 3,
    blocks: [
      makeBlock('navigation', '1.0', 'block-nav', {
        brand: '澄明科技',
        aria_label: '主导航',
        items: [
          { label: '首页', href: '/' },
          { label: '关于', href: '/about' },
          { label: '动态', href: '/articles' },
        ],
      }),
      makeBlock('hero_banner', '1.1', 'block-hero', {
        title: '把复杂的内容运营，交给清晰的区块',
        subtitle: '页面由受 schema 约束的区块装配，运营调整版式不再依赖发版。',
        align: 'left',
        image_alt: '',
        cta_label: '了解方案',
        cta_href: '/about',
      }),
      makeBlock('rich_text', '1.0', 'block-rich-text', {
        blocks: [
          { kind: 'heading', text: '我们如何工作' },
          {
            kind: 'paragraph',
            text: '先把内容结构沉淀为协议，再让编辑与发布围绕同一份数据运转。',
          },
          { kind: 'list_item', text: '区块 schema 只追加版本，历史内容持续可读' },
          { kind: 'list_item', text: '页面按有序区块装配，不引入任意 HTML/CSS' },
          { kind: 'list_item', text: '渲染层统一取数，动态区块不自行发起请求' },
        ],
      }),
      makeBlock('image', '1.0', 'block-image', {
        src: '/media/placeholder.svg',
        alt: '团队协作示意图',
        caption: 'M2 使用本地占位图，M4 接媒体库。',
      }),
      makeBlock('list', '1.0', 'block-list', {
        title: '最新动态',
        layout: 'grid',
        empty_text: '内容正在准备中。',
      }),
      makeBlock('footer', '1.0', 'block-footer', {
        copyright: '© 2026 澄明科技',
        links: [
          { label: '隐私政策', href: '/privacy' },
          { label: '联系我们', href: '/contact' },
        ],
      }),
    ],
  }
}

/**
 * 本地 mock 仓库：内存 Map 为主，可选写入 localStorage 便于刷新后保留编辑结果。
 * 读取缓存时逐层校验页面与区块结构；损坏条目被忽略并记录到 getIssues()，
 * 编辑器可提示并调用 reset() 恢复种子数据，而不是白屏。
 */
export function createMockPageDocumentRepository(
  seed: readonly PageDocument[] = [createDemoPageDocument()],
  options: MockPageRepositoryOptions = {},
): PageDocumentRepository {
  const storageKey = options.storageKey ?? DEFAULT_STORAGE_KEY
  const persist = options.persist ?? true
  const pages = new Map<string, PageDocument>()
  const issues: string[] = []

  function applySeed(): void {
    pages.clear()
    for (const page of seed) {
      pages.set(page.id, cloneJson(page))
    }
  }

  function restore(): void {
    if (typeof window === 'undefined') return
    try {
      const raw = window.localStorage.getItem(storageKey)
      if (!raw) return
      const parsed: unknown = JSON.parse(raw)
      if (!Array.isArray(parsed)) {
        issues.push('本地 mock 页面缓存格式不正确，已使用种子数据。')
        return
      }
      for (const item of parsed) {
        const { page, discarded } = sanitizePageDocument(item)
        if (!page) {
          issues.push('本地 mock 缓存中有页面结构损坏，已忽略该页面。')
          continue
        }
        if (discarded > 0) {
          issues.push(`页面 ${page.id} 有 ${discarded} 个损坏区块，已忽略并保留其余内容。`)
        }
        pages.set(page.id, page)
      }
    } catch {
      // 浏览器禁用存储或缓存不是合法 JSON 时继续使用种子数据。
      issues.push('本地 mock 页面缓存无法解析，已使用种子数据。')
    }
  }

  function persistPages(): void {
    if (!persist || typeof window === 'undefined') return
    try {
      window.localStorage.setItem(storageKey, JSON.stringify([...pages.values()]))
    } catch {
      // 存储配额或隐私模式限制不影响当前会话内的编辑。
    }
  }

  applySeed()
  if (persist) restore()

  return {
    async load(id) {
      const page = pages.get(id)
      return page ? cloneJson(page) : undefined
    },
    async save(document) {
      const { page, discarded } = sanitizePageDocument(document)
      if (!page || discarded > 0) {
        throw new Error('页面结构损坏，请修复或重置本地 mock 数据后再保存')
      }

      // 乐观锁语义：每次保存成功 revision + 1；M4 由服务端检查客户端持有的 revision。
      const next: PageDocument = { ...page, revision: page.revision + 1 }
      pages.set(next.id, next)
      persistPages()
      return cloneJson(next)
    },
    getIssues() {
      return [...issues]
    },
    async reset(id) {
      if (id) {
        pages.delete(id)
        const seedPage = seed.find((page) => page.id === id)
        if (seedPage) pages.set(id, cloneJson(seedPage))
      } else {
        applySeed()
      }
      issues.length = 0
      persistPages()
    },
  }
}

/** 兼容旧测试/调用的结构性判断：页面对象必须能通过 sanitize。 */
export function isPageDocument(value: unknown): value is PageDocument {
  const { page, discarded } = sanitizePageDocument(value)
  return Boolean(page) && discarded === 0 && isRecord(value)
}

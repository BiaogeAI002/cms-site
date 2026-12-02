import {
  createMockBlockDataResolver,
  defaultBlockDefinitions,
  resolvePageBlockData,
  type BlockDataMap,
  type BlockInstance,
} from '@cms/blocks'

/**
 * M2 公开站点的演示页面：用真实区块定义装配，数据由 mock resolver 注入。
 * M3/M4 将由发布快照提供页面 JSON，这里只保留装配与渲染边界。
 */
const DEMO_ARTICLES = [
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
  {
    title: '为什么区块 schema 只追加版本',
    description: '已存内容不应因组件升级而失效。',
    href: '/articles/versioning-blocks',
  },
] as const

export function createDemoBlock(
  type: string,
  version: string,
  id: string,
  config: Readonly<Record<string, unknown>>,
): BlockInstance {
  const definition = defaultBlockDefinitions.get(type, version)
  if (!definition) throw new Error(`缺少区块定义 ${type}@${version}`)
  return {
    id,
    type,
    schema_version: version,
    config: { ...definition.defaults, ...config },
    slots: {},
  }
}

export const DEMO_PAGE_BLOCKS: readonly BlockInstance[] = [
  createDemoBlock('navigation', '1.0', 'site-nav', {
    brand: '澄明科技',
    aria_label: '主导航',
    items: [
      { label: '首页', href: '/' },
      { label: '关于', href: '/about' },
      { label: '动态', href: '/articles' },
      { label: '联系', href: '/contact' },
    ],
  }),
  createDemoBlock('hero_banner', '1.1', 'site-hero', {
    title: '把复杂的内容运营，交给清晰的区块',
    subtitle: '页面由受 schema 约束的区块装配，运营调整版式不再依赖发版。',
    align: 'left',
    cta_label: '了解方案',
    cta_href: '/about',
  }),
  createDemoBlock('rich_text', '1.0', 'site-rich-text', {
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
  createDemoBlock('image', '1.0', 'site-image', {
    src: '/media/demo-image.svg',
    alt: '团队围绕页面装配图协作',
    caption: '示意图：区块、数据与发布快照的关系。',
  }),
  createDemoBlock('list', '1.0', 'site-list', {
    title: '最新动态',
    layout: 'grid',
    empty_text: '内容正在准备中。',
  }),
  createDemoBlock('footer', '1.0', 'site-footer', {
    copyright: '© 2026 澄明科技',
    links: [
      { label: '隐私政策', href: '/privacy' },
      { label: '联系我们', href: '/contact' },
    ],
  }),
]

/** 批量解析页面取数后交给 App；SSR 与客户端使用同一份 mock，避免 hydration 不一致。 */
export async function loadDemoPage(): Promise<{
  blocks: readonly BlockInstance[]
  data: BlockDataMap
}> {
  const data = await resolvePageBlockData(
    DEMO_PAGE_BLOCKS,
    defaultBlockDefinitions,
    createMockBlockDataResolver({ articles: DEMO_ARTICLES }),
  )
  return { blocks: DEMO_PAGE_BLOCKS, data }
}

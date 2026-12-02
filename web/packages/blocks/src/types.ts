import type { Component } from 'vue'

/**
 * 区块协议类型，字段与 contracts/openapi.yaml 的 Block / BlockSchema 保持一致。
 *
 * 页面区块来自 API 或历史发布数据，渲染前不能假设字段完整；
 * 因此渲染组件接收宽松的 BlockNode，而不是直接信任 BlockInstance。
 */
export interface BlockSlotSchema {
  readonly name: string
  readonly description: string
  /** 允许放入该槽位的区块类型；null/undefined 表示不限制。 */
  readonly allowed_types?: readonly string[] | null
  /** 槽位最少子区块数，对应 API-044 的 min_items；缺省按契约取 0。 */
  readonly minItems: number
  /** 槽位最多子区块数，对应 API-044 的 max_items；缺省按契约取 50。 */
  readonly maxItems: number
  /** 同一槽位是否禁止 type/schema_version/config 完全相同的子区块，对应 unique_items。 */
  readonly uniqueItems: boolean
}

export interface BlockSchema {
  readonly type: string
  readonly schema_version: string
  readonly title: string
  readonly description: string
  readonly category: string
  /** 该版本配置的 JSON Schema；编辑器据此生成表单，保存前用于校验。 */
  readonly config_schema: Readonly<Record<string, unknown>>
  readonly slots: readonly BlockSlotSchema[]
  /**
   * 动态区块的取数声明，对应 API-044 的 data_requirement；null 表示不需要额外数据。
   *
   * HTTP provider 在 parseBlockSchema 中把 snake_case 的 data_requirement 归一化成该
   * camelCase 字段，页面取数 resolver 统一读取 definition.dataRequirement。
   */
  readonly dataRequirement: BlockDataRequirement | null
  readonly deprecated: boolean
}

/** 通过服务端校验的区块实例；保存与发布链路使用该结构。 */
export interface BlockInstance {
  readonly id: string
  readonly type: string
  readonly schema_version: string
  readonly config: Readonly<Record<string, unknown>>
  readonly slots: Readonly<Record<string, readonly BlockInstance[]>>
}

/** 渲染/编辑层接受的宽松区块节点：字段缺失或类型异常时走安全降级，而不是崩溃。 */
export interface BlockNode {
  readonly id?: string
  readonly type?: string
  readonly schema_version?: string
  readonly config?: unknown
  readonly slots?: unknown
}

/**
 * 动态区块的取数声明：区块只描述需要什么数据，由页面渲染层批量解析后注入，
 * 避免每个区块各自请求导致重复调用与瀑布式加载（M4 接公开 API）。
 */
export interface BlockDataRequirement {
  readonly source: string
  readonly collection?: string
  readonly limit?: number
  readonly params?: Readonly<Record<string, unknown>>
}

/**
 * 区块定义把协议 schema 与前端渲染/编辑组件绑定在一起。
 * 注册表按 type@version 保存定义，编辑器只能从非 deprecated 的最新版本新建区块。
 */
export interface BlockDefinition {
  readonly type: string
  readonly version: string
  readonly defaults: Readonly<Record<string, unknown>>
  readonly dataRequirement: BlockDataRequirement | null
  readonly schema: BlockSchema
  readonly view: Component
  readonly edit: Component
}

/**
 * 媒体 id → 最终图片地址的解析接口。
 *
 * 旧版 hero_banner@1.0 的 config 只保存 image_media_id；M2 用 mock 映射，
 * M4 接公开端媒体引用解析（服务端返回最终 URL）。
 */
export interface BlockMediaResolver {
  resolveImageUrl(mediaId: string): string | undefined
}

/** 区块 View 组件统一入参；data 是按区块 id 注入的解析结果。 */
export interface BlockViewProps {
  readonly block: BlockNode
  readonly config: Readonly<Record<string, unknown>>
  readonly data?: unknown
  readonly mode?: BlockRenderMode
  readonly mediaResolver?: BlockMediaResolver
}

/** 区块 Edit 组件统一入参；配置变更通过 update:config 抛给页面编辑器。 */
export interface BlockEditProps {
  readonly block: BlockNode
  readonly schema: BlockSchema
  readonly config: Readonly<Record<string, unknown>>
  readonly data?: unknown
}

export type BlockRenderMode = 'site' | 'admin'

export type BlockFallbackReason =
  | 'unknown-type'
  | 'depth-exceeded'
  | 'invalid-block'
  | 'disallowed-type'

/** 公开端/管理端降级事件，交给可注入的 reporter 采集 warning 与指标（AC-033）。 */
export interface BlockDegradationEvent {
  readonly reason: BlockFallbackReason
  readonly mode: BlockRenderMode
  readonly blockId?: string
  readonly type?: string
  readonly version?: string
  /** 子区块被槽位 allowed_types 拒绝时记录槽位名。 */
  readonly slot?: string
}

export interface BlockDegradationReporter {
  report(event: BlockDegradationEvent): void
}

/** 导航/页脚等区块共用的链接项结构。 */
export interface LinkItem {
  readonly label: string
  readonly href: string
}

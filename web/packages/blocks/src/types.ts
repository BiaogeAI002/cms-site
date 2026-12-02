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

/** 区块 View 组件统一入参；data 是按区块 id 注入的解析结果。 */
export interface BlockViewProps {
  readonly block: BlockNode
  readonly config: Readonly<Record<string, unknown>>
  readonly data?: unknown
}

/** 区块 Edit 组件统一入参；配置变更通过 update:config 抛给页面编辑器。 */
export interface BlockEditProps {
  readonly block: BlockNode
  readonly schema: BlockSchema
  readonly config: Readonly<Record<string, unknown>>
  readonly data?: unknown
}

export type BlockRenderMode = 'site' | 'admin'

export type BlockFallbackReason = 'unknown-type' | 'depth-exceeded' | 'invalid-block'

/** 导航/页脚等区块共用的链接项结构。 */
export interface LinkItem {
  readonly label: string
  readonly href: string
}

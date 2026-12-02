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

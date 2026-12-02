import { describe, expect, it, vi } from 'vitest'
import { defaultBlockDefinitions } from '../default-definitions'
import { BlockDefinitionRegistry } from '../definition-registry'
import { collectBlockDataRequests } from '../resolver/block-data-resolver'
import { createHttpSchemaSource, parseBlockSchema, parseBlockSchemaList } from '../schema-loader'
import type { BlockDefinition } from '../types'
import { validateBlockConfig } from '../validate-config'
import { validateBlockTree } from '../validate-tree'

/**
 * API-044 `GET /api/v1/blocks/schemas` 的真实响应形状：
 * 顶层与槽位字段使用 snake_case，slot 约束为必填，data_requirement 必填可空。
 */
const API_LIST_SCHEMA = {
  type: 'list',
  schema_version: '1.0',
  title: '列表',
  description: '按取数声明展示文章条目，区块本身不发起请求。',
  category: 'content',
  config_schema: {
    type: 'object',
    additionalProperties: false,
    properties: {
      title: { type: 'string' },
      tags: { type: 'array', minItems: 2, maxItems: 3, uniqueItems: true, items: { type: 'string' } },
    },
  },
  slots: [
    {
      name: 'actions',
      description: '列表顶部操作区。',
      allowed_types: ['button_link'],
      min_items: 1,
      max_items: 3,
      unique_items: true,
    },
  ],
  data_requirement: {
    source: 'collection',
    collection: 'articles',
    limit: 6,
    params: { channel_id: 'channel-1' },
  },
  deprecated: false,
}

function copyOfApiSchema(): Record<string, unknown> {
  return JSON.parse(JSON.stringify(API_LIST_SCHEMA)) as Record<string, unknown>
}

function listNode(
  id: string,
  children: readonly unknown[] | undefined = undefined,
  config: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    id,
    type: 'list',
    schema_version: '1.0',
    config,
    slots: children === undefined ? {} : { actions: children },
  }
}

function buttonNode(id: string, config: Record<string, unknown> = { label: '按钮', href: '/' }) {
  return {
    id,
    type: 'button_link',
    schema_version: '1.0',
    config,
    slots: {},
  }
}

/** 用服务端 schema 覆盖随包定义的 schema 与取数声明，模拟 M4 的 provider → definition 装配。 */
function registryWithServerSchema(schema = parseBlockSchema(API_LIST_SCHEMA)): BlockDefinitionRegistry {
  const base = defaultBlockDefinitions.get('list', '1.0')!
  const serverDefinition: BlockDefinition = {
    ...base,
    // 服务端 config_schema 只声明 title/tags，默认配置必须同步收窄才能通过注册校验。
    defaults: { title: '最新动态' },
    schema,
    dataRequirement: schema.dataRequirement,
  }

  const registry = new BlockDefinitionRegistry()
  registry.register(serverDefinition)
  registry.register(defaultBlockDefinitions.get('button_link', '1.0')!)
  return registry
}

describe('API-044 schema 契约映射', () => {
  it('把 snake_case 字段映射为前端模型字段，而不是静默丢弃', () => {
    // Act
    const [schema] = parseBlockSchemaList({ items: [API_LIST_SCHEMA] })

    // Assert
    expect(schema?.dataRequirement).toEqual({
      source: 'collection',
      collection: 'articles',
      limit: 6,
      params: { channel_id: 'channel-1' },
    })
    expect(schema?.slots[0]).toEqual({
      name: 'actions',
      description: '列表顶部操作区。',
      allowed_types: ['button_link'],
      minItems: 1,
      maxItems: 3,
      uniqueItems: true,
    })
    // 前端模型不再保留 API 的 snake_case 命名，避免 resolver 读到 undefined。
    expect(schema).not.toHaveProperty('data_requirement')
    expect(schema?.slots[0]).not.toHaveProperty('min_items')
    expect(schema?.slots[0]).not.toHaveProperty('max_items')
    expect(schema?.slots[0]).not.toHaveProperty('unique_items')
  })

  it('HTTP schema 源完整保留服务端 list 的取数声明', async () => {
    const fetchImpl = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ items: [API_LIST_SCHEMA] }),
    })) as unknown as typeof fetch

    const schemas = await createHttpSchemaSource('/api/v1/blocks/schemas', fetchImpl).load()

    expect(schemas[0]?.dataRequirement).toEqual(API_LIST_SCHEMA.data_requirement)
    expect(schemas[0]?.slots[0]?.maxItems).toBe(3)
  })

  it('缺省字段按契约默认值补齐，data_requirement 缺省为 null', () => {
    const input = copyOfApiSchema()
    delete input.data_requirement
    input.slots = [{ name: 'actions', description: '' }]

    // Act
    const schema = parseBlockSchema(input)

    // Assert
    expect(schema.dataRequirement).toBeNull()
    expect(schema.slots[0]).toMatchObject({
      minItems: 0,
      maxItems: 50,
      uniqueItems: false,
    })
  })

  it('data_requirement 显式 null 与可空 collection/limit 归一化为 undefined', () => {
    const input = copyOfApiSchema()
    input.data_requirement = null
    expect(parseBlockSchema(input).dataRequirement).toBeNull()

    const withNullableFields = copyOfApiSchema()
    withNullableFields.data_requirement = {
      source: 'collection',
      collection: null,
      limit: null,
    }
    expect(parseBlockSchema(withNullableFields).dataRequirement).toEqual({
      source: 'collection',
    })
  })

  it('未知字段被忽略且不抛错，data_requirement 内只保留已知字段', () => {
    const input = copyOfApiSchema()
    input.future_property = { anything: true }
    const slots = input.slots as Record<string, unknown>[]
    slots[0]!.future_slot_limit = 99
    input.data_requirement = {
      ...(input.data_requirement as Record<string, unknown>),
      future_source_option: 'ignored',
    }

    // Act
    const schema = parseBlockSchema(input)

    // Assert
    expect(schema.dataRequirement).toEqual({
      source: 'collection',
      collection: 'articles',
      limit: 6,
      params: { channel_id: 'channel-1' },
    })
    expect(schema).not.toHaveProperty('future_property')
    expect(schema.slots[0]).not.toHaveProperty('future_slot_limit')
  })

  it('明确拒绝类型错误的映射字段，避免脏 schema 进入注册表', () => {
    const invalidRequirement = copyOfApiSchema()
    invalidRequirement.data_requirement = 'oops'
    expect(() => parseBlockSchema(invalidRequirement)).toThrow(/data_requirement 必须是对象或 null/)

    const blankSource = copyOfApiSchema()
    blankSource.data_requirement = { source: '', params: {} }
    expect(() => parseBlockSchema(blankSource)).toThrow(/source 不能为空/)

    const badCollection = copyOfApiSchema()
    badCollection.data_requirement = { source: 'collection', collection: 42 }
    expect(() => parseBlockSchema(badCollection)).toThrow(/collection 必须是字符串或 null/)

    const badLimit = copyOfApiSchema()
    badLimit.data_requirement = { source: 'collection', limit: -1 }
    expect(() => parseBlockSchema(badLimit)).toThrow(/limit 必须是非负整数或 null/)

    const badParams = copyOfApiSchema()
    badParams.data_requirement = { source: 'collection', params: [] }
    expect(() => parseBlockSchema(badParams)).toThrow(/params 必须是对象/)
  })

  it('明确拒绝非法槽位约束', () => {
    const negativeMin = copyOfApiSchema()
    ;(negativeMin.slots as Record<string, unknown>[])[0]!.min_items = -1
    expect(() => parseBlockSchema(negativeMin)).toThrow(/min_items 必须是非负整数/)

    const fractionalMax = copyOfApiSchema()
    ;(fractionalMax.slots as Record<string, unknown>[])[0]!.max_items = 1.5
    expect(() => parseBlockSchema(fractionalMax)).toThrow(/max_items 必须是非负整数/)

    const nonBooleanUnique = copyOfApiSchema()
    ;(nonBooleanUnique.slots as Record<string, unknown>[])[0]!.unique_items = 'yes'
    expect(() => parseBlockSchema(nonBooleanUnique)).toThrow(/unique_items 必须是布尔值/)
  })
})

describe('映射字段与前端校验/resolver 联动', () => {
  it('resolver 从映射后的 definition.dataRequirement 收集取数请求', () => {
    // Arrange：服务端 list schema 经 provider 映射后装配成 definition。
    const schema = parseBlockSchema(API_LIST_SCHEMA)
    const registry = registryWithServerSchema(schema)
    const definition = registry.get('list', '1.0')!

    // Assert：definition.dataRequirement 正是映射后的 camelCase 字段。
    expect(definition.dataRequirement).toEqual(schema.dataRequirement)
    expect(definition.dataRequirement).not.toBeNull()

    // Act
    const requests = collectBlockDataRequests([listNode('list-1')], registry)

    // Assert
    expect(requests).toEqual([
      {
        blockId: 'list-1',
        type: 'list',
        version: '1.0',
        requirement: {
          source: 'collection',
          collection: 'articles',
          limit: 6,
          params: { channel_id: 'channel-1' },
        },
      },
    ])
  })

  it('解析后的 slot 约束直接驱动 validateBlockTree', () => {
    const registry = registryWithServerSchema()

    // 少于 min_items=1：缺失槽位按空数组处理。
    expect(validateBlockTree([listNode('empty')], registry).map((issue) => issue.code)).toContain(
      'too-few-slot-items',
    )

    // 超过 max_items=3。
    const tooMany = [
      buttonNode('b1'),
      buttonNode('b2', { label: '按钮 2', href: '/2' }),
      buttonNode('b3', { label: '按钮 3', href: '/3' }),
      buttonNode('b4', { label: '按钮 4', href: '/4' }),
    ]
    expect(
      validateBlockTree([listNode('many', tooMany)], registry).map((issue) => issue.code),
    ).toContain('too-many-slot-items')

    // unique_items=true：config 键顺序不同但内容相同也应判定重复。
    const duplicate = [
      buttonNode('b1', { label: '按钮', href: '/', meta: { a: [1, 2] } }),
      buttonNode('b2', { href: '/', meta: { a: [1, 2] }, label: '按钮' }),
    ]
    const duplicateIssues = validateBlockTree([listNode('dup', duplicate)], registry)
    expect(duplicateIssues.map((issue) => issue.code)).toContain('duplicate-slot-items')
    expect(duplicateIssues.some((issue) => issue.path.endsWith('actions[1]'))).toBe(true)
  })

  it('同一棵树同时报告 config 数组约束与槽位约束', () => {
    const registry = registryWithServerSchema()

    // config.tags 少于 config_schema 的 minItems=2；同时槽位为空触发 min_items=1。
    const issues = validateBlockTree([listNode('combo', undefined, { tags: ['a'] })], registry)
    const codes = issues.map((issue) => issue.code)

    expect(codes).toContain('invalid-config')
    expect(codes).toContain('too-few-slot-items')
    expect(issues.some((issue) => issue.path === 'blocks[0].config.tags')).toBe(true)
  })

  it('API-044 schemaOverrides 与随包 schema 一样参与槽位与 config 校验', () => {
    // 随包 list 定义没有 actions 槽位；服务端 schema 覆盖后才声明 min_items=1。
    const issues = validateBlockTree([listNode('server', [], { tags: ['a'] })], defaultBlockDefinitions, {
      schemaOverrides: new Map([['list@1.0', parseBlockSchema(API_LIST_SCHEMA)]]),
    })
    const codes = issues.map((issue) => issue.code)

    expect(codes).toContain('too-few-slot-items')
    expect(codes).toContain('invalid-config')
    expect(codes).not.toContain('invalid-slots')
  })

  it('validateBlockConfig 继续按 config_schema 的 minItems/maxItems/uniqueItems 拒绝配置', () => {
    const schema = parseBlockSchema(API_LIST_SCHEMA)

    expect(validateBlockConfig(schema, { tags: ['a'] }).map((issue) => issue.path)).toEqual([
      'config.tags',
    ])
    expect(validateBlockConfig(schema, { tags: ['a', 'a'] }).map((issue) => issue.path)).toEqual([
      'config.tags[1]',
    ])
    expect(
      validateBlockConfig(schema, { tags: ['a', 'b', 'c', 'd'] }).map((issue) => issue.path),
    ).toEqual(['config.tags'])
    expect(validateBlockConfig(schema, { tags: ['a', 'b'] })).toEqual([])
  })

  it('唯一性比较容错损坏子区块，不因脏数据中断整树校验', () => {
    const registry = registryWithServerSchema()

    // 非对象子区块与缺少 type/version 的子区块由 visit 报 invalid-block，
    // 唯一性扫描跳过它们，避免把不同损坏数据误判为重复。
    const issues = validateBlockTree(
      [
        listNode('broken', [
          'oops',
          { id: 'half', config: {} },
          buttonNode('undefined-config', { label: '按钮', href: '/', extra: undefined }),
        ]),
      ],
      registry,
    )

    expect(issues.filter((issue) => issue.code === 'invalid-block')).toHaveLength(2)
    expect(issues.some((issue) => issue.code === 'duplicate-slot-items')).toBe(false)
  })
})

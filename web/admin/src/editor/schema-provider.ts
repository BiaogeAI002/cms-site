import {
  BLOCK_DEFINITIONS,
  createHttpSchemaSource,
  parseBlockSchemaList,
  type BlockSchema,
} from '@cms/blocks'

/**
 * 编辑器读取区块 schema 的接口。
 *
 * M2 默认返回随包 schema；M4 用 createHttpBlockSchemaProvider 接 API-044（列表）
 * 与 API-045（按类型）返回的服务端注册表。契约未就绪时 mock provider 可替换，
 * 编辑器不直接依赖 fetch 或具体后端地址。
 */
export interface BlockSchemaProvider {
  readonly name: string
  loadAll(): Promise<readonly BlockSchema[]>
  loadType(blockType: string): Promise<readonly BlockSchema[]>
}

export function createStaticBlockSchemaProvider(
  name: string,
  schemas: readonly BlockSchema[],
): BlockSchemaProvider {
  return {
    name,
    async loadAll() {
      return [...schemas]
    },
    async loadType(blockType) {
      return schemas.filter((schema) => schema.type === blockType)
    },
  }
}

export const bundledBlockSchemaProvider = createStaticBlockSchemaProvider(
  'bundled',
  BLOCK_DEFINITIONS.map((definition) => definition.schema),
)

/**
 * API-044/045 HTTP provider：服务端返回 `{ items: BlockSchema[] }`。
 * 会话与 CSRF 由 M4 的 api-client 统一注入；此处只负责读取与结构校验。
 */
export function createHttpBlockSchemaProvider(
  baseUrl = '/api/v1/blocks/schemas',
  fetchImpl: typeof fetch = fetch,
): BlockSchemaProvider {
  const listSource = createHttpSchemaSource(baseUrl, fetchImpl)
  return {
    name: baseUrl,
    loadAll: () => listSource.load(),
    async loadType(blockType) {
      const url = `${baseUrl.replace(/\/$/, '')}/${encodeURIComponent(blockType)}`
      const response = await fetchImpl(url, { headers: { accept: 'application/json' } })
      if (!response.ok) {
        throw new Error(`加载区块 schema 失败：${url} 返回 ${response.status}`)
      }
      return parseBlockSchemaList(await response.json())
    },
  }
}

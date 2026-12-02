import type { components, operations, paths } from './generated/schema'

/**
 * API 客户端骨架：M0 只导出契约生成类型，不手写接口结构。
 *
 * M2 在此增加请求封装（会话 Cookie、X-CSRF-Token、统一错误响应解析），
 * 类型仍由 `contracts/openapi.lock.json` 生成，禁止手工修改 generated/schema.ts。
 */
export type { components, operations, paths }
export type ApiComponents = components
export type ApiOperations = operations
export type ApiPaths = paths

/* eslint-disable */
/**
 * 契约类型桩（非生成版本）。
 *
 * 当仓库根契约锁文件 contracts/openapi.lock.json 尚未落地时，api-client 使用这份最小类型，
 * 保证 web 工作区 typecheck 与构建可用。锁文件就绪后执行：
 *
 *   pnpm --filter @cms/api-client generate
 *
 * 脚本会用 openapi-typescript 生成真实类型并整体覆盖本文件。
 */
export interface paths {}
export interface webhooks {}
export interface components {}
export type $defs = Record<string, never>
export type operations = Record<string, never>

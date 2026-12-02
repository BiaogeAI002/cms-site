/**
 * 公开 API 模式的构建期开关与生产护栏。
 *
 * 后端 `/public/v1/*` 默认按客户端 IP 限流 120 次/分钟，且尚无构建 token 或
 * 限流豁免；逐路由 SSG 请求会触发 429。因此生产构建（vite build）只要检测到
 * `CMS_PUBLIC_API_BASE_URL`，就必须同时看到显式 opt-in，否则在配置加载阶段
 * 直接失败，避免把实验能力误带进发布流水线。
 */
export type SiteBuildCommand = 'build' | 'serve'

export interface PublicApiModeOptions {
  /** Vite 命令：生产构建为 build，开发服务器为 serve。 */
  readonly command: SiteBuildCommand
  /** `CMS_PUBLIC_API_BASE_URL` 原始值；空白视为未配置。 */
  readonly apiBaseUrl?: string
  /** `CMS_PUBLIC_API_ALLOW_PRODUCTION=true` 表示显式接受实验性 API 模式的风险。 */
  readonly allowExperimentalProduction?: boolean
  /** `CMS_PUBLIC_API_BUILD_TOKEN`：预留给后端构建 token，当前后端尚未校验。 */
  readonly buildToken?: string
}

export interface PublicApiModeConfig {
  readonly apiBaseUrl?: string
  /** 生产构建是否通过 opt-in 或 build token 显式启用了实验性 API 模式。 */
  readonly explicitProductionOptIn: boolean
  readonly usedBuildToken: boolean
}

export class PublicApiModeError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'PublicApiModeError'
  }
}

const PRODUCTION_GUARD_MESSAGE =
  '公开 API 模式禁止直接用于生产构建：后端 /public/v1 默认限流 120 次/分钟，' +
  '且尚无构建 token 或限流豁免；逐路由构建 500 页级站点会触发 429。' +
  '整站发布请使用 content.json 快照：' +
  'CMS_SITE_SNAPSHOT=/path/to/release-snapshot.json pnpm --filter @cms/site build:release。' +
  '如确需在小站点或按需场景启用实验性 API 模式，请显式设置 ' +
  'CMS_PUBLIC_API_ALLOW_PRODUCTION=true（或提供 CMS_PUBLIC_API_BUILD_TOKEN；' +
  '后端 token 校验与限流豁免仍列为 M5 后续项）。'

/** 校验 API 基地址必须是 http(s) 绝对地址，避免把相对路径当端点拼接。 */
function normalizeApiBaseUrl(raw: string | undefined): string | undefined {
  const trimmed = raw?.trim() ?? ''
  if (trimmed.length === 0) return undefined

  let url: URL
  try {
    url = new URL(trimmed)
  } catch {
    throw new PublicApiModeError(
      `CMS_PUBLIC_API_BASE_URL 必须是绝对地址（例如 https://api.example.com）：${trimmed}`,
    )
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new PublicApiModeError(
      `CMS_PUBLIC_API_BASE_URL 只支持 http(s) 协议：${trimmed}`,
    )
  }
  return trimmed
}

/**
 * 解析 API 模式配置；生产构建未显式 opt-in 时抛错，错误信息说明限流原因与快照模式替代方案。
 * 开发服务器不受生产护栏限制，便于本地联调公开端接口。
 */
export function resolvePublicApiMode(options: PublicApiModeOptions): PublicApiModeConfig {
  const apiBaseUrl = normalizeApiBaseUrl(options.apiBaseUrl)
  if (!apiBaseUrl) {
    return { apiBaseUrl: undefined, explicitProductionOptIn: false, usedBuildToken: false }
  }

  const buildToken = options.buildToken?.trim() ?? ''
  const usedBuildToken = buildToken.length > 0
  const explicitProductionOptIn =
    options.allowExperimentalProduction === true || usedBuildToken

  if (options.command === 'build' && !explicitProductionOptIn) {
    throw new PublicApiModeError(PRODUCTION_GUARD_MESSAGE)
  }

  return { apiBaseUrl, explicitProductionOptIn, usedBuildToken }
}

/// <reference types="vite/client" />

/**
 * 构建期注入的发布快照 JSON 与部署覆盖项。
 * - `__CMS_SITE_SNAPSHOT_JSON__`：M3 发布批次导出的站点快照（只含已发布内容）；
 *   未提供时使用 fixtures/demo-release.json 作为本地演示输入。
 * - `__CMS_SITE_BASE_URL__`：部署域名覆盖，留空时由站点快照的 domain 推导。
 * - `__CMS_PUBLIC_API_BASE_URL__`：公开端 API 地址；生产构建还要求
 *   `CMS_PUBLIC_API_ALLOW_PRODUCTION=true` 或 `CMS_PUBLIC_API_BUILD_TOKEN`，
 *   否则 vite 配置阶段直接失败（见 site/src/config/public-api-mode.ts）。
 */
declare const __CMS_SITE_SNAPSHOT_JSON__: string | undefined
declare const __CMS_SITE_BASE_URL__: string | undefined
declare const __CMS_PUBLIC_API_BASE_URL__: string | undefined

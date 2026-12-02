// @vitest-environment node
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { loadConfigFromFile } from 'vite'

const siteDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const configFile = path.join(siteDir, 'vite.config.ts')
const ENV_KEYS = [
  'CMS_PUBLIC_API_BASE_URL',
  'CMS_PUBLIC_API_ALLOW_PRODUCTION',
  'CMS_PUBLIC_API_BUILD_TOKEN',
  'CMS_SITE_ALLOW_DEMO_SNAPSHOT',
] as const

const originalEnv = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]))

afterEach(() => {
  for (const key of ENV_KEYS) {
    const value = originalEnv[key]
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
})

function loadBuildConfig() {
  process.env.CMS_SITE_ALLOW_DEMO_SNAPSHOT = 'true'
  return loadConfigFromFile({ command: 'build', mode: 'production' }, configFile, siteDir)
}

describe('vite 构建配置的 API 模式护栏', () => {
  it('生产构建配置 API 地址且无 opt-in 时配置加载失败', async () => {
    process.env.CMS_PUBLIC_API_BASE_URL = 'https://api.cms.example.com'

    await expect(loadBuildConfig()).rejects.toThrow(/限流 120 次\/分钟/)
  })

  it('显式 opt-in 后构建配置注入 API 地址', async () => {
    process.env.CMS_PUBLIC_API_BASE_URL = 'https://api.cms.example.com'
    process.env.CMS_PUBLIC_API_ALLOW_PRODUCTION = 'true'

    const loaded = await loadBuildConfig()

    expect(loaded?.config.define?.__CMS_PUBLIC_API_BASE_URL__).toBe(
      JSON.stringify('https://api.cms.example.com'),
    )
  })

  it('构建 token 同样放行并注入 API 地址', async () => {
    process.env.CMS_PUBLIC_API_BASE_URL = 'https://api.cms.example.com'
    process.env.CMS_PUBLIC_API_BUILD_TOKEN = 'token-1'

    const loaded = await loadBuildConfig()

    expect(loaded?.config.define?.__CMS_PUBLIC_API_BASE_URL__).toBe(
      JSON.stringify('https://api.cms.example.com'),
    )
  })
})

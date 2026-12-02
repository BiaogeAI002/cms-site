import { describe, expect, it } from 'vitest'
import { PublicApiModeError, resolvePublicApiMode } from '../config/public-api-mode'

describe('公开 API 模式生产护栏', () => {
  it('生产构建配置 API 地址但未 opt-in 时 fail-fast', () => {
    expect(() =>
      resolvePublicApiMode({
        command: 'build',
        apiBaseUrl: 'https://api.cms.example.com',
      }),
    ).toThrow(PublicApiModeError)

    expect(() =>
      resolvePublicApiMode({
        command: 'build',
        apiBaseUrl: 'https://api.cms.example.com',
      }),
    ).toThrow(/限流 120 次\/分钟/)
  })

  it('错误信息给出快照模式替代方案与 opt-in 方式', () => {
    let message = ''
    try {
      resolvePublicApiMode({ command: 'build', apiBaseUrl: 'https://api.example.com' })
    } catch (error) {
      message = (error as Error).message
    }

    expect(message).toContain('CMS_SITE_SNAPSHOT')
    expect(message).toContain('build:release')
    expect(message).toContain('CMS_PUBLIC_API_ALLOW_PRODUCTION=true')
    expect(message).toContain('CMS_PUBLIC_API_BUILD_TOKEN')
    expect(message).toContain('M5')
  })

  it('显式 opt-in 允许生产构建启用实验性 API 模式', () => {
    expect(
      resolvePublicApiMode({
        command: 'build',
        apiBaseUrl: ' https://api.example.com ',
        allowExperimentalProduction: true,
      }),
    ).toEqual({
      apiBaseUrl: 'https://api.example.com',
      explicitProductionOptIn: true,
      usedBuildToken: false,
    })
  })

  it('构建 token 视为显式 opt-in，并标记 token 使用状态', () => {
    expect(
      resolvePublicApiMode({
        command: 'build',
        apiBaseUrl: 'https://api.example.com',
        buildToken: ' build-token-1 ',
      }),
    ).toEqual({
      apiBaseUrl: 'https://api.example.com',
      explicitProductionOptIn: true,
      usedBuildToken: true,
    })
  })

  it('空白 token 与非 true 的 opt-in 不豁免生产护栏', () => {
    for (const allowExperimentalProduction of [false, undefined]) {
      expect(() =>
        resolvePublicApiMode({
          command: 'build',
          apiBaseUrl: 'https://api.example.com',
          allowExperimentalProduction,
          buildToken: '   ',
        }),
      ).toThrow(PublicApiModeError)
    }
  })

  it('开发服务器允许直接联调公开 API', () => {
    expect(
      resolvePublicApiMode({ command: 'serve', apiBaseUrl: 'http://localhost:8000' }),
    ).toEqual({
      apiBaseUrl: 'http://localhost:8000',
      explicitProductionOptIn: false,
      usedBuildToken: false,
    })
  })

  it('未配置地址时返回快照模式', () => {
    expect(resolvePublicApiMode({ command: 'build' })).toEqual({
      apiBaseUrl: undefined,
      explicitProductionOptIn: false,
      usedBuildToken: false,
    })
    expect(
      resolvePublicApiMode({ command: 'build', apiBaseUrl: '   ', buildToken: 'token' }),
    ).toEqual({ apiBaseUrl: undefined, explicitProductionOptIn: false, usedBuildToken: false })
  })

  it('非绝对地址或非 http(s) 协议直接失败', () => {
    for (const apiBaseUrl of ['/api', 'api.example.com', 'ftp://api.example.com']) {
      expect(() => resolvePublicApiMode({ command: 'serve', apiBaseUrl })).toThrow(
        PublicApiModeError,
      )
    }
  })
})

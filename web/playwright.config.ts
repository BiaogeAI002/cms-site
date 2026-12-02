import { defineConfig, devices } from '@playwright/test'

/**
 * 视觉回归统一在 Playwright 自带 Chromium（由 @playwright/test 版本固定）中运行，
 * 不依赖系统 Chrome。站点使用仓库内置 Noto Sans SC 子集字体，配合固定
 * viewport/DPR/reducedMotion 与测试内的日期/随机数冻结，保证本机与 CI 结果一致。
 *
 * 运行：
 *   pnpm exec playwright install --with-deps chromium
 *   pnpm test:visual            # 校验基线
 *   pnpm test:visual:update     # 更新基线（需与 CI 相同的 Playwright 版本）
 */
export default defineConfig({
  testDir: './tests/visual',
  fullyParallel: false,
  // 单 worker 避免并发渲染导致的字体/布局竞态；视觉用例本身只有 9 张截图。
  workers: 1,
  retries: 0,
  reporter: 'list',
  expect: {
    toHaveScreenshot: {
      // 同一 Chromium 构建 + 内置字体下应逐像素一致；不允许环境差异被阈值掩盖。
      maxDiffPixelRatio: 0,
      threshold: 0.2,
      animations: 'disabled',
      caret: 'hide',
      scale: 'css',
    },
  },
  use: {
    baseURL: 'http://127.0.0.1:5174',
    colorScheme: 'light',
    locale: 'zh-CN',
    timezoneId: 'Asia/Shanghai',
    reducedMotion: 'reduce',
    deviceScaleFactor: 1,
    trace: 'retain-on-failure',
  },
  webServer: {
    command: 'pnpm --filter @cms/site dev -- --host 127.0.0.1 --port 5174 --strictPort',
    url: 'http://127.0.0.1:5174',
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        // 不使用 channel: 'chrome'；空的 channel 保证使用 Playwright 自带 Chromium。
        channel: undefined,
        deviceScaleFactor: 1,
        viewport: { width: 1440, height: 900 },
      },
    },
  ],
})

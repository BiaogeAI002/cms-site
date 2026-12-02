import { defineConfig, devices } from '@playwright/test'

/**
 * 视觉回归：对公开站点演示页的关键区块，在 375/768/1440 三个宽度截图。
 * 运行：pnpm test:visual；更新基线：pnpm test:visual:update。
 * 本地使用系统 Chrome（channel: 'chrome'）；CI 未安装浏览器时先执行
 * pnpm exec playwright install --with-deps chromium 并把 channel 改为内置 chromium。
 */
export default defineConfig({
  testDir: './tests/visual',
  fullyParallel: false,
  reporter: 'list',
  expect: {
    toHaveScreenshot: {
      maxDiffPixelRatio: 0.01,
      animations: 'disabled',
      caret: 'hide',
    },
  },
  use: {
    baseURL: 'http://127.0.0.1:5174',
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
      use: { ...devices['Desktop Chrome'], channel: 'chrome', viewport: { width: 1440, height: 900 } },
    },
  ],
})

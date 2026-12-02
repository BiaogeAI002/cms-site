import { defineConfig, devices } from '@playwright/test'

/**
 * 视觉回归统一在 Playwright 自带 Chromium（由 @playwright/test 版本固定）中运行，
 * 不依赖系统 Chrome。截图对象是 `site/dist` 的构建产物（静态服务器托管），
 * 而不是 dev server：SSR HTML、page-data.json、内置字体与生产 CSS 一并进入基线。
 * 站点使用仓库内置 Noto Sans SC 子集，配合固定 viewport/DPR/reducedMotion
 * 与测试内的日期/随机数冻结，保证本机与 CI 结果一致。
 *
 * 运行：
 *   pnpm exec playwright install --with-deps chromium
 *   pnpm test:visual            # 构建 site/dist 后校验基线
 *   pnpm test:visual:update     # 更新基线（需与 CI 相同的 Playwright 版本）
 */
export default defineConfig({
  testDir: './tests/visual',
  fullyParallel: false,
  // 单 worker 避免并发渲染导致的字体/布局竞态；视觉用例共 27 张截图。
  workers: 1,
  retries: 0,
  reporter: [
    ['list'],
    ['html', { outputFolder: 'playwright-report/visual', open: 'never' }],
    ['junit', { outputFile: 'test-results/visual-junit.xml' }],
  ],
  outputDir: 'test-results/visual',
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
    baseURL: 'http://127.0.0.1:4174',
    colorScheme: 'light',
    locale: 'zh-CN',
    timezoneId: 'Asia/Shanghai',
    reducedMotion: 'reduce',
    deviceScaleFactor: 1,
    // 固定字体渲染相关环境，避免系统 fallback 或强制颜色改变截图。
    forcedColors: 'none',
    trace: 'retain-on-failure',
  },
  webServer: {
    // 测试脚本先用严格 build:release 路径构建演示快照，再由静态服务器托管 dist。
    command: 'node site/scripts/serve-dist.mjs --port 4174 --host 127.0.0.1',
    url: 'http://127.0.0.1:4174/',
    reuseExistingServer: !process.env.CI,
    timeout: 300_000,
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

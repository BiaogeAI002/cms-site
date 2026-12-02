import { expect, test } from '@playwright/test'

const VIEWPORTS = [375, 768, 1440] as const

// 首页、文章页与频道页覆盖三种页面装配：区块树、富文本正文、文章列表。
const KEY_PAGES = [
  { name: 'home', path: '/' },
  { name: 'article', path: '/articles/blocks-practice' },
  { name: 'channel', path: '/articles' },
] as const

// 固定页面内时间与随机数，避免后续内容引入动态数据时产生非确定截图。
const FIXED_NOW = Date.UTC(2026, 0, 1)

for (const width of VIEWPORTS) {
  test.describe(`公开站点页面 ${width}px`, () => {
    test.use({ viewport: { width, height: 900 } })

    for (const keyPage of KEY_PAGES) {
      test(`${keyPage.name} 页面`, async ({ page }) => {
        await page.addInitScript((now) => {
          Date.now = () => now
          Math.random = () => 0.42
        }, FIXED_NOW)

        await page.goto(keyPage.path)
        await page.waitForSelector('.site-shell')
        await page.evaluate(async () => {
          // 等内置字形加载完成，避免截图落在系统字体 fallback 上。
          await Promise.all([
            document.fonts.load('400 16px "CMS Demo Sans"'),
            document.fonts.load('700 16px "CMS Demo Sans"'),
            document.fonts.load('400 16px "CMS Demo Sans Extended"'),
            document.fonts.load('700 16px "CMS Demo Sans Extended"'),
          ])
          await document.fonts.ready
        })

        await expect(page).toHaveScreenshot(`page-${keyPage.name}-${width}.png`, {
          fullPage: true,
        })
      })
    }
  })
}

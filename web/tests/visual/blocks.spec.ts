import { expect, test } from '@playwright/test'

const VIEWPORTS = [375, 768, 1440] as const
const KEY_BLOCKS = [
  { type: 'navigation', name: 'navigation' },
  { type: 'hero_banner', name: 'hero' },
  { type: 'rich_text', name: 'rich-text' },
  { type: 'image', name: 'image' },
  { type: 'list', name: 'list' },
  { type: 'footer', name: 'footer' },
] as const

// 固定页面内时间与随机数，避免后续演示数据引入动态内容时产生非确定截图。
const FIXED_NOW = Date.UTC(2026, 0, 1)

for (const width of VIEWPORTS) {
  test.describe(`公开站点区块 ${width}px`, () => {
    test.use({ viewport: { width, height: 900 } })

    for (const block of KEY_BLOCKS) {
      test(`${block.name} 区块`, async ({ page }) => {
        await page.addInitScript((now) => {
          Date.now = () => now
          Math.random = () => 0.42
        }, FIXED_NOW)

        await page.goto('/')
        await page.waitForLoadState('networkidle')
        await page.evaluate(async () => {
          // 等内置字形加载完成，避免截图落在系统字体 fallback 上。
          await Promise.all([
            document.fonts.load('400 16px "CMS Demo Sans"'),
            document.fonts.load('700 16px "CMS Demo Sans"'),
          ])
          await document.fonts.ready
        })

        const locator = page.locator(`[data-block-type="${block.type}"]`).first()
        await expect(locator).toBeVisible()
        await expect(locator).toHaveScreenshot(`${block.name}-${width}.png`)
      })
    }
  })
}

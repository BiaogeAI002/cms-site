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

for (const width of VIEWPORTS) {
  test.describe(`公开站点区块 ${width}px`, () => {
    test.use({ viewport: { width, height: 900 } })

    for (const block of KEY_BLOCKS) {
      test(`${block.name} 区块`, async ({ page }) => {
        await page.goto('/')
        const locator = page.locator(`[data-block-type="${block.type}"]`).first()
        await expect(locator).toBeVisible()
        await expect(locator).toHaveScreenshot(`${block.name}-${width}.png`)
      })
    }
  })
}

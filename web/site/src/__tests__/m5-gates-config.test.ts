import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const SITE_DIR = path.dirname(fileURLToPath(import.meta.url))
const WEB_DIR = path.resolve(SITE_DIR, '../../..')

function read(relativePath: string): string {
  return readFileSync(path.join(WEB_DIR, relativePath), 'utf8')
}

describe('M5 gate configuration', () => {
  it('runs visual regression against the built release output', () => {
    const config = read('playwright.config.ts')
    expect(config).toContain(
      'node site/scripts/serve-dist.mjs --port 4174 --host 127.0.0.1',
    )
    expect(config).toContain('http://127.0.0.1:4174/')
  })

  it('includes public entry hydration in coverage', () => {
    const config = read('vitest.config.ts')
    expect(config).not.toContain("'site/src/entry-client.ts'")
  })
})

import { existsSync, mkdtempSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { defineConfig, devices } from '@playwright/test'

const webRoot = path.dirname(new URL(import.meta.url).pathname)
const repoRoot = path.resolve(webRoot, '..')
const tempRoot =
  process.env.CMS_E2E_ROOT ?? mkdtempSync(path.join(os.tmpdir(), 'cms-site-e2e-'))
const localPython = path.join(repoRoot, '.venv/bin/python')

process.env.CMS_E2E_TEMP_ROOT = tempRoot
process.env.CMS_E2E_ROOT = tempRoot
process.env.CMS_RELEASE_ROOT ??= path.join(tempRoot, 'releases')
process.env.CMS_MEDIA_ROOT ??= path.join(tempRoot, 'media')
process.env.CMS_E2E_API_URL ??= 'http://127.0.0.1:8011'
process.env.CMS_E2E_BACKEND_PORT ??= '8011'
process.env.CMS_E2E_MEDIA_PORT ??= '4181'
process.env.CMS_MEDIA_BASE_URL ??= `http://127.0.0.1:${process.env.CMS_E2E_MEDIA_PORT}/media`
process.env.CMS_PREVIEW_BASE_URL ??= 'http://127.0.0.1:8011/preview'
process.env.CMS_ENV ??= 'test'
process.env.CMS_SECRET_KEY ??= 'e2e-secret-key-with-at-least-thirty-two-characters'
process.env.CMS_E2E_PASSWORD ??= 'StrongPass123!'
process.env.CMS_DATABASE_URL ??=
  'mysql+pymysql://root:root@127.0.0.1:3306/cms_e2e'
process.env.CMS_E2E_PYTHON ??= existsSync(localPython) ? localPython : 'python'
process.env.CMS_ALLOWED_ORIGINS ??= '[]'
process.env.PYTHONPATH = [path.join(repoRoot, 'backend'), process.env.PYTHONPATH]
  .filter(Boolean)
  .join(path.delimiter)

export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 180_000,
  globalSetup: './tests/e2e/global-setup.ts',
  globalTeardown: './tests/e2e/global-teardown.ts',
  reporter: [
    ['list'],
    ['html', { outputFolder: 'playwright-report/e2e', open: 'never' }],
    ['junit', { outputFile: 'test-results/e2e-junit.xml' }],
  ],
  outputDir: 'test-results/e2e',
  use: {
    baseURL: process.env.CMS_E2E_API_URL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
    locale: 'zh-CN',
    timezoneId: 'Asia/Shanghai',
  },
  webServer: process.env.CMS_E2E_BACKEND_EXTERNAL
    ? undefined
    : {
        command: 'bash ../scripts/start-e2e-backend.sh',
        url: `${process.env.CMS_E2E_API_URL}/healthz`,
        reuseExistingServer: false,
        timeout: 120_000,
        stdout: 'pipe',
        stderr: 'pipe',
      },
  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        channel: undefined,
      },
    },
  ],
})

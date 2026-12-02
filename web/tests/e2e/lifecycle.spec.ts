import { expect, test } from '@playwright/test'
import {
  apiBaseUrl,
  buildReleaseSite,
  getWithRetry,
  loginAs,
  mediaRoot,
  mutate,
  runWorker,
  startMediaServer,
  startStaticSite,
  type JsonObject,
} from './support'

test('内容创建、审核、发布、公开读取、下线与回滚全生命周期', async ({ page, playwright }) => {
  const suffix = `${Date.now()}-${process.pid}`
  const channelSlug = `e2e-news-${suffix}`
  const articleSlug = `e2e-article-${suffix}`
  const unauth = await playwright.request.newContext({ baseURL: apiBaseUrl() })
  const admin = await loginAs(playwright, 'admin')
  const editor = await loginAs(playwright, 'editor')
  const author = await loginAs(playwright, 'author')
  const reviewer = await loginAs(playwright, 'reviewer')
  const mediaServer = await startMediaServer(mediaRoot())

  try {
    expect((await unauth.get('/api/v1/pages')).status()).toBe(401)

    const channel = await mutate<JsonObject>(editor, 'post', '/api/v1/channels', {
      name: `E2E News ${suffix}`,
      slug: channelSlug,
    })
    const home = await mutate<JsonObject>(author, 'post', '/api/v1/pages', {
      channel_id: channel.id,
      title: 'M5 E2E Home',
      slug: `e2e-home-${suffix}`,
    })
    const homeWithBlocks = await mutate<JsonObject>(
      author,
      'put',
      `/api/v1/pages/${home.id}/blocks`,
      {
        revision: home.revision,
        blocks: [
          {
            id: crypto.randomUUID(),
            type: 'hero_banner',
            schema_version: '1.1',
            config: {
              title: 'M5 E2E Home',
              subtitle: 'Release-backed public site',
              align: 'left',
            },
            slots: {},
          },
        ],
      },
    )
    const article = await mutate<JsonObject>(author, 'post', '/api/v1/articles', {
      channel_id: channel.id,
      title: 'M5 E2E Article',
      slug: articleSlug,
      summary: 'E2E article summary',
      body_html: '<p>E2E lifecycle article body</p>',
    })

    expect(
      (
        await author.context.post(`/api/v1/pages/${homeWithBlocks.id}/approve`, {
          headers: author.headers,
        })
      ).status(),
    ).toBe(403)
    await mutate(author, 'post', `/api/v1/pages/${homeWithBlocks.id}/submit-review`, {})
    await mutate(author, 'post', `/api/v1/articles/${article.id}/submit-review`, {})
    await mutate(reviewer, 'post', `/api/v1/pages/${homeWithBlocks.id}/approve`, {})
    await mutate(reviewer, 'post', `/api/v1/articles/${article.id}/approve`, {})

    const currentSite = (await (await admin.context.get('/api/v1/site')).json()) as {
      revision: number
    }
    await mutate(admin, 'patch', '/api/v1/site', {
      revision: currentSite.revision,
      home_page_id: homeWithBlocks.id,
    })
    const release = await mutate<JsonObject>(
      admin,
      'post',
      '/api/v1/publishing/releases',
      { note: 'M5 lifecycle' },
      { headers: { 'Idempotency-Key': `m5-release-${suffix}` } },
    )
    await runWorker()

    expect((await admin.context.get(`/api/v1/publishing/releases/${release.id}`)).status()).toBe(
      200,
    )
    expect((await unauth.get('/public/v1/home')).status()).toBe(200)
    expect((await unauth.get(`/public/v1/articles/${articleSlug}`)).status()).toBe(200)
    expect((await unauth.get('/public/v1/sitemap')).status()).toBe(200)

    const pdf = await mutate<JsonObject>(
      editor,
      'post',
      '/api/v1/media',
      undefined,
      {
        multipart: {
          file: {
            name: 'manual.pdf',
            mimeType: 'application/pdf',
            buffer: Buffer.from('%PDF-1.4\n%%EOF'),
          },
        },
      },
    )
    const mediaResponse = await unauth.get(String(pdf.url))
    expect(mediaResponse.status()).toBe(200)
    expect(mediaResponse.headers()['content-type']).toBe('application/pdf')
    expect(mediaResponse.headers()['content-disposition']).toContain('attachment')
    expect(mediaResponse.headers()['x-content-type-options']).toBe('nosniff')
    expect(new URL(String(pdf.url)).port).not.toBe(new URL(apiBaseUrl()).port)

    await buildReleaseSite()
    const siteServer = await startStaticSite()
    try {
      const homeResponse = await page.goto(siteServer.url)
      expect(homeResponse?.status()).toBe(200)
      expect(homeResponse?.headers()['content-security-policy']).toContain("script-src 'self'")
      expect(
        await page.locator('script:not([src]):not([type="application/ld+json"])').count(),
      ).toBe(0)
      await expect(page.getByRole('heading', { name: 'M5 E2E Home' })).toBeVisible()

      await page.goto(`${siteServer.url}/${channelSlug}`)
      await expect(page.getByRole('heading', { name: `E2E News ${suffix}` })).toBeVisible()

      const articlePath = `/${channelSlug}/${articleSlug}`
      await page.goto(`${siteServer.url}${articlePath}`)
      await expect(page.getByText('E2E lifecycle article body')).toBeVisible()

      await mutate(editor, 'post', `/api/v1/articles/${article.id}/unpublish`, {})
      await runWorker()
      await buildReleaseSite()

      expect((await getWithRetry(unauth, `/public/v1/articles/${articleSlug}`)).status()).toBe(404)
      const removedSitemap = await getWithRetry(unauth, '/public/v1/sitemap')
      expect(JSON.stringify(await removedSitemap.json())).not.toContain(articleSlug)
      const unavailable = await page.goto(`${siteServer.url}${articlePath}`)
      expect(unavailable?.status()).toBe(404)

      await mutate(
        admin,
        'post',
        '/api/v1/publishing/rollback',
        { target_release_id: release.id },
        { headers: { 'Idempotency-Key': `m5-rollback-${suffix}` } },
      )
      await runWorker()
      await buildReleaseSite()

      const restored = await page.goto(`${siteServer.url}${articlePath}`)
      expect(restored?.status()).toBe(200)
      await expect(page.getByText('E2E lifecycle article body')).toBeVisible()
    } finally {
      await siteServer.close()
    }
  } finally {
    await mediaServer.close()
    await unauth.dispose()
    await admin.context.dispose()
    await editor.context.dispose()
    await author.context.dispose()
    await reviewer.context.dispose()
  }
})

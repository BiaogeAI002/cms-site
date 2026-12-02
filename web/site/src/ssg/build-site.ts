import { createSSRApp } from 'vue'
import { renderToString } from 'vue/server-renderer'
import App from '../App.vue'
import type { SiteRepository } from '../data/repository'
import { buildNotFoundPage, buildPage, type BuiltPage, type PageRenderData } from '../pages/page-model'
import type { JsonLdNode } from '../seo/json-ld'
import { renderHead } from '../seo/head'
import type { ResolvedSeo } from '../seo/metadata'
import { normalizeRoutePath } from '../site-routing'
import { renderRedirects } from './redirects'
import { renderRobots } from './robots'
import { renderSitemap } from './sitemap'

export interface RenderedPage {
  readonly path: string
  readonly html: string
  readonly head: string
  readonly pageData: PageRenderData
  readonly seo: ResolvedSeo
  readonly jsonLd: readonly JsonLdNode[]
  readonly locale: string
}

export interface SiteBuild {
  /** 全部需要输出的内容路由；首页、频道、单页与文章，顺序稳定便于产物比对。 */
  listRoutes(): Promise<string[]>
  renderRoute(path: string): Promise<RenderedPage>
  renderNotFound(): Promise<RenderedPage>
  renderSitemap(): Promise<string>
  renderRobots(): Promise<string>
  renderRedirects(): Promise<string>
}

/** SSG 构建器：Preact/Vue SSR 输出正文，SEO head 单独生成，由 prerender 合并进模板。 */
export function createSiteBuild(repository: SiteRepository): SiteBuild {
  return {
    async listRoutes() {
      const [contentPaths, channels] = await Promise.all([
        repository.listContentPaths(),
        repository.listChannels(),
      ])
      const routes = new Set<string>(['/'])
      for (const path of [...contentPaths, ...channels.map((channel) => channel.path)]) {
        const normalized = normalizeRoutePath(path)
        if (normalized) routes.add(normalized)
      }
      return [...routes].sort()
    },
    async renderRoute(path: string) {
      const built = await buildPage(repository, path)
      return renderBuiltPage(built, normalizeRoutePath(path) ?? '/', repository.site.locale)
    },
    async renderNotFound() {
      return renderBuiltPage(buildNotFoundPage(repository, '/404'), '/404', repository.site.locale)
    },
    renderSitemap: () => renderSitemap(repository),
    renderRobots: async () => renderRobots(repository),
    renderRedirects: () => renderRedirects(repository),
  }
}

async function renderBuiltPage(built: BuiltPage, path: string, repositorySiteLocale: string): Promise<RenderedPage> {
  const app = createSSRApp(App, { page: built.page })
  const html = await renderToString(app)
  return Object.freeze({
    path,
    html,
    head: renderHead(built.seo, built.jsonLd),
    pageData: built.page,
    seo: built.seo,
    jsonLd: built.jsonLd,
    locale: repositorySiteLocale,
  })
}

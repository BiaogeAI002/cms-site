import { createSiteRepository, type SiteDataSourceOptions } from './data/provider'
import { createSiteBuild, type SiteBuild } from './ssg/build-site'

/**
 * SSR/SSG 入口：prerender 脚本导入构建后的本模块，按发布快照输出全部页面。
 * 开发服务器的 page-data 中间件也复用同一入口，保证数据与正式构建一致。
 */
export async function createSiteBuildFromSnapshot(options: SiteDataSourceOptions = {}): Promise<SiteBuild> {
  const repository = await createSiteRepository(options)
  return createSiteBuild(repository)
}

export async function createSiteBuildForProject(): Promise<SiteBuild> {
  return createSiteBuildFromSnapshot()
}

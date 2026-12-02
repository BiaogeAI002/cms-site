import type { SiteRepository } from '../data/repository'

/**
 * 输出 M3 同构的 redirects.json：数组元素为 `{from_path,to_path,status_code}`。
 * 托管层（Nginx map 或 CDN 规则）据此生成 301，运行时无需应用服务器参与。
 */
export async function renderRedirects(repository: SiteRepository): Promise<string> {
  const redirects = await repository.listRedirects()
  const payload = redirects.map((redirect) =>
    Object.freeze({
      from_path: redirect.fromPath,
      to_path: redirect.toPath,
      status_code: redirect.statusCode,
    }),
  )
  return `${JSON.stringify(payload, null, 2)}\n`
}

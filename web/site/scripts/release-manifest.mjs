/**
 * M3 发布清单与站点产物的一致性校验。
 *
 * M3 Worker 产出 `manifest.json`：`{release_id, items:[{resource_type, resource_id,
 * revision_id, path}]}`，每个 item 对应一条 `release_items` 冻结快照；HTML 产物
 * 以 `<path>/index.html` 登记为 `release_artifacts(artifact_type=html)`。
 * `web/site` 预渲染额外为每个内容路由写出 `<path>/page-data.json`，客户端
 * hydration 只读这份同名同路径的静态 JSON。
 *
 * 校验目标：manifest 中每个内容路径都必须有 HTML 与 page-data，page-data 的
 * `path`/`kind` 必须与 manifest 的路径和资源类型一致；dist 中除频道页
 * （由 channels 派生、不属于 release_items）外不允许出现 manifest 之外的
 * page-data 或 HTML，频道页本身也必须同时具备 HTML 与 page-data，
 * 防止旧内容残留或路径错配被发布。
 */
export class ReleaseManifestError extends Error {
  constructor(message) {
    super(message)
    this.name = 'ReleaseManifestError'
  }
}

/** 与 site-routing.ts 的契约 Path 字符集保持一致。 */
const PATH_PATTERN = /^\/[a-z0-9/_-]*$/
const RESOURCE_TYPES = new Set(['page', 'article'])

function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function requireString(value, field) {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new ReleaseManifestError(`${field} 必须是非空字符串`)
  }
  return value.trim()
}

function requirePath(value, field) {
  const path = requireString(value, field)
  if (!path.startsWith('/') || path.includes('..') || path.includes('\\') || path.includes('%')) {
    throw new ReleaseManifestError(`${field} 不是合法站点路径：${path}`)
  }
  if (path.length > 1 && path.endsWith('/')) {
    throw new ReleaseManifestError(`${field} 不能以斜杠结尾：${path}`)
  }
  if (!PATH_PATTERN.test(path)) {
    throw new ReleaseManifestError(`${field} 含契约 Path 之外的字符：${path}`)
  }
  return path
}

/** 解析并校验 M3 manifest.json；字段名与后端 SimpleTemplateRenderer 输出一致。 */
export function parseReleaseManifest(value) {
  if (!isRecord(value)) throw new ReleaseManifestError('manifest.json 必须是对象')

  const releaseId = requireString(value.release_id, 'release_id')
  if (!Array.isArray(value.items)) {
    throw new ReleaseManifestError('manifest.json 的 items 必须是数组')
  }

  const seenPaths = new Set()
  const items = value.items.map((raw, index) => {
    if (!isRecord(raw)) throw new ReleaseManifestError(`items[${index}] 不是对象`)

    const resourceType = requireString(raw.resource_type, `items[${index}].resource_type`)
    if (!RESOURCE_TYPES.has(resourceType)) {
      throw new ReleaseManifestError(
        `items[${index}].resource_type 必须是 page/article：${resourceType}`,
      )
    }
    const path = requirePath(raw.path, `items[${index}].path`)
    if (path === '/' && resourceType !== 'page') {
      throw new ReleaseManifestError(`items[${index}] 只有 page 可以占用站点根路径 /`)
    }
    if (seenPaths.has(path)) {
      throw new ReleaseManifestError(`manifest.json 重复登记路径：${path}`)
    }
    seenPaths.add(path)

    return Object.freeze({
      resourceType,
      resourceId: requireString(raw.resource_id, `items[${index}].resource_id`),
      revisionId: requireString(raw.revision_id, `items[${index}].revision_id`),
      path,
    })
  })

  return Object.freeze({ releaseId, items: Object.freeze(items) })
}

/** page-data 的 kind 与 manifest 资源类型的唯一映射；首页是 page 的特例。 */
export function expectedPageDataKind(item) {
  if (item.resourceType === 'article') return 'article'
  return item.path === '/' ? 'home' : 'page'
}

/**
 * 校验构建产物清单。
 * entries: [{ routePath, pageDataPath, kind, hasHtml }]，由 CLI 扫描 dist 的 page-data 得到；
 * htmlRoutes: dist 中所有 HTML 路由（404.html 由 CLI 排除），用于发现没有 page-data 的残留 HTML。
 * 频道页（kind=channel）允许存在于 manifest 之外，因为由 channels 派生，但必须同时有 HTML。
 */
export function verifyBuiltManifest(manifest, entries, { htmlRoutes = [] } = {}) {
  if (!Array.isArray(entries)) throw new ReleaseManifestError('构建产物条目必须是数组')
  if (!Array.isArray(htmlRoutes)) throw new ReleaseManifestError('HTML 路由必须是数组')

  const byPath = new Map()
  for (const entry of entries) {
    if (!isRecord(entry)) throw new ReleaseManifestError('构建产物条目不是对象')
    const routePath = requirePath(entry.routePath, 'page-data 所在路由')
    if (byPath.has(routePath)) {
      throw new ReleaseManifestError(`构建产物重复出现 page-data：${routePath}`)
    }
    byPath.set(routePath, entry)
  }

  const htmlRouteSet = new Set()
  for (const route of htmlRoutes) {
    if (typeof route !== 'string' || !route.startsWith('/')) {
      throw new ReleaseManifestError(`HTML 路由必须是站点内绝对路径：${String(route)}`)
    }
    htmlRouteSet.add(route)
  }

  const manifestPaths = new Set(manifest.items.map((item) => item.path))
  for (const item of manifest.items) {
    const entry = byPath.get(item.path)
    if (!entry) {
      throw new ReleaseManifestError(
        `manifest 条目 ${item.path} 缺少 page-data.json；发布产物不完整`,
      )
    }
    if (entry.hasHtml !== true) {
      throw new ReleaseManifestError(
        `manifest 条目 ${item.path} 缺少 ${item.path === '/' ? 'index.html' : `${item.path.slice(1)}/index.html`}`,
      )
    }
    if (entry.pageDataPath !== item.path) {
      throw new ReleaseManifestError(
        `page-data.json 的 path 与 manifest 不一致：文件位于 ${entry.routePath}，内容为 ${entry.pageDataPath}，manifest 为 ${item.path}`,
      )
    }
    const expectedKind = expectedPageDataKind(item)
    if (entry.kind !== expectedKind) {
      throw new ReleaseManifestError(
        `page-data.json 的 kind 与 manifest 不一致：${item.path} 期望 ${expectedKind}，实际 ${entry.kind}`,
      )
    }
  }

  const extras = []
  for (const [routePath, entry] of byPath) {
    if (manifestPaths.has(routePath)) continue
    // 频道页不在 release_items 中，由站点 channels 派生；其他多余 page-data 视为残留/错配。
    if (entry.kind === 'channel') {
      if (entry.hasHtml !== true) {
        throw new ReleaseManifestError(`频道页 ${routePath} 缺少 index.html`)
      }
      extras.push(routePath)
      continue
    }
    throw new ReleaseManifestError(
      `构建产物存在 manifest 之外的 page-data：${routePath}（kind=${entry.kind}）`,
    )
  }

  // HTML 也必须受 manifest/频道页约束；没有 page-data 的残留 HTML 不会被上面的扫描发现。
  for (const routePath of htmlRouteSet) {
    if (manifestPaths.has(routePath)) continue
    if (byPath.get(routePath)?.kind === 'channel') continue
    throw new ReleaseManifestError(`构建产物存在 manifest 之外的 HTML：${routePath}`)
  }

  return { itemCount: manifest.items.length, channelPaths: extras.sort() }
}

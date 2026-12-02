import { MediaReferencedError, NotFoundError, ValidationError } from './errors'
import { generateUuid } from './id'
import {
  assertUploadInspection,
  inspectMediaFile,
  readFileBytes,
  sha256Hex,
  type Media,
  type MediaKind,
  type MediaList,
} from './media'
import type { MediaReferenceStore } from './media-references'

/** 媒体列表查询参数对齐契约 API-039：kind/q/page/page_size。 */
export interface MediaListQuery {
  readonly kind?: MediaKind
  readonly q?: string
  readonly page?: number
  readonly page_size?: number
}

export interface MediaUploadInput {
  readonly file: File
  readonly altText?: string
}

/** 上传/删除都走该接口，M4 换成真实 API-040/043 时视图无需改动。 */
export interface MediaRepository {
  list(query?: MediaListQuery): Promise<MediaList>
  get(id: string): Promise<Media | undefined>
  upload(input: MediaUploadInput): Promise<Media>
  delete(id: string): Promise<void>
  /** 删除前的引用提示；M4 若服务端不提供，可返回空数组并由 delete 的 409 兜底。 */
  references(id: string): readonly string[]
}

export interface MockMediaRepositoryOptions {
  readonly siteId?: string
  readonly referenceStore?: MediaReferenceStore
  readonly maxBytes?: number
  readonly idFactory?: () => string
  readonly now?: () => Date
  readonly urlForUpload?: (file: File, id: string) => string
}

const DEFAULT_SITE_ID = 'site-main'

function cloneMedia(media: Media): Media {
  return { ...media }
}

function isImage(media: Media): boolean {
  return media.mime_type.startsWith('image/')
}

function createObjectUrl(file: File): string | undefined {
  try {
    if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
      return URL.createObjectURL(file)
    }
  } catch {
    // 部分测试环境/隐私模式不提供 object URL，继续使用稳定的 mock 路径。
  }
  return undefined
}

/**
 * 本地 mock 媒体仓库：上传时再次按 magic number 校验，模拟服务端 API-040
 * 不信任扩展名与 Content-Type 的行为；删除时检查引用并返回 409。
 * 上传内容只保留在当前会话（M4 由真实 API 与对象存储接管）。
 */
export function createMockMediaRepository(
  seed: readonly Media[] = [],
  options: MockMediaRepositoryOptions = {},
): MediaRepository {
  const siteId = options.siteId ?? DEFAULT_SITE_ID
  const media = new Map<string, Media>(seed.map((item) => [item.id, cloneMedia(item)]))

  return {
    async list(query = {}) {
      const page = query.page ?? 1
      const pageSize = query.page_size ?? 20
      if (!Number.isInteger(page) || page < 1) throw new ValidationError('page 必须是从 1 开始的整数')
      if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > 100) {
        throw new ValidationError('page_size 必须是 1~100 的整数')
      }
      if ((query.q?.length ?? 0) > 200) throw new ValidationError('搜索关键词最多 200 个字符')

      const keyword = query.q?.trim().toLowerCase() ?? ''
      const filtered = [...media.values()]
        .filter((item) => {
          if (query.kind === 'image') return isImage(item)
          if (query.kind === 'document') return item.mime_type === 'application/pdf'
          return true
        })
        .filter((item) => !keyword || item.filename.toLowerCase().includes(keyword))
        .sort((left, right) => {
          const byCreated = right.created_at.localeCompare(left.created_at)
          return byCreated !== 0 ? byCreated : right.id.localeCompare(left.id)
        })

      const total = filtered.length
      const totalPages = total === 0 ? 0 : Math.ceil(total / pageSize)
      const start = (page - 1) * pageSize
      return {
        items: filtered.slice(start, start + pageSize).map(cloneMedia),
        pagination: { page, page_size: pageSize, total, total_pages: totalPages },
      }
    },

    async get(id) {
      const item = media.get(id)
      return item ? cloneMedia(item) : undefined
    },

    async upload(input) {
      const { file, altText } = input
      const inspection = await inspectMediaFile(file, options.maxBytes)
      const mimeType = assertUploadInspection(inspection)

      const normalizedAlt = altText?.trim() ?? ''
      if (normalizedAlt.length > 200) throw new ValidationError('替代文本最多 200 个字符')

      const bytes = await readFileBytes(file)
      const id = (options.idFactory ?? generateUuid)()
      const url =
        options.urlForUpload?.(file, id) ??
        createObjectUrl(file) ??
        `${typeof window !== 'undefined' ? window.location.origin : 'https://media.mock.local'}/media/mock/${id}/${encodeURIComponent(file.name)}`

      const record: Media = {
        id,
        site_id: siteId,
        filename: file.name,
        mime_type: mimeType,
        size_bytes: file.size,
        // mock 不解码图片尺寸；契约允许 null，M4 由服务端读取真实宽高。
        width: null,
        height: null,
        url,
        alt_text: normalizedAlt.length > 0 ? normalizedAlt : null,
        sha256: await sha256Hex(bytes),
        created_at: (options.now?.() ?? new Date()).toISOString(),
        revision: 1,
      }

      media.set(id, record)
      return cloneMedia(record)
    },

    async delete(id) {
      const current = media.get(id)
      if (!current) throw new NotFoundError(`媒体 ${id} 不存在`)
      const references = options.referenceStore?.labelsFor(id) ?? []
      if (references.length > 0) throw new MediaReferencedError(references)
      media.delete(id)
    },

    references(id) {
      return options.referenceStore?.labelsFor(id) ?? []
    },
  }
}

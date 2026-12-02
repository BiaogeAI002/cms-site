/**
 * 媒体引用登记表（M2 mock 专用）。
 *
 * 契约的删除媒体接口在被引用时返回 409；媒体列表本身不返回引用来源。
 * M2 没有真实数据库，因此用这张表记录“页面/文章 → 媒体”的引用，供媒体库
 * 在删除前展示来源并禁用删除按钮。M4 接真实 API 后，删除仍以服务端 409 为准。
 */
export interface MediaReferenceSeed {
  readonly mediaId: string
  readonly sourceKey: string
  readonly label: string
}

export class MediaReferenceStore {
  private readonly byMedia = new Map<string, Map<string, string>>()

  constructor(seed: readonly MediaReferenceSeed[] = []) {
    for (const entry of seed) {
      this.add(entry.mediaId, entry.sourceKey, entry.label)
    }
  }

  /** 更新某个内容源对媒体的全部引用；被移除的旧引用会一并清理。 */
  setSource(sourceKey: string, labelsByMediaId: Readonly<Record<string, string>>): void {
    for (const sources of this.byMedia.values()) {
      sources.delete(sourceKey)
    }
    for (const [mediaId, label] of Object.entries(labelsByMediaId)) {
      this.add(mediaId, sourceKey, label)
    }
  }

  labelsFor(mediaId: string): readonly string[] {
    return [...(this.byMedia.get(mediaId)?.values() ?? [])]
  }

  private add(mediaId: string, sourceKey: string, label: string): void {
    let sources = this.byMedia.get(mediaId)
    if (!sources) {
      sources = new Map<string, string>()
      this.byMedia.set(mediaId, sources)
    }
    sources.set(sourceKey, label)
  }
}

export function createMediaReferenceStore(
  seed: readonly MediaReferenceSeed[] = [],
): MediaReferenceStore {
  return new MediaReferenceStore(seed)
}

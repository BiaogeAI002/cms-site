/**
 * 管理端内容仓库的错误类型。
 *
 * M2 仓库是本地 mock，但调用方（编辑器、媒体库）按契约 HTTP 语义处理错误：
 * 409 冲突要提示用户刷新/合并，415/413 要指出上传被拒原因，422 要展示字段错误。
 * M4 换成真实 API 时，HTTP 客户端只需把响应映射成同样的错误类型，视图无需改动。
 */
export type RepositoryErrorCode =
  | 'CONFLICT'
  | 'VALIDATION_ERROR'
  | 'UNSUPPORTED_MEDIA_TYPE'
  | 'PAYLOAD_TOO_LARGE'
  | 'NOT_FOUND'

export class RepositoryError extends Error {
  readonly status: number
  readonly code: RepositoryErrorCode

  constructor(status: number, code: RepositoryErrorCode, message: string) {
    super(message)
    this.name = 'RepositoryError'
    this.status = status
    this.code = code
  }
}

/** revision/version 与当前值不一致；调用方不得自动重试覆盖。 */
export class ConflictError extends RepositoryError {
  readonly currentRevision: number | undefined

  constructor(message: string, currentRevision?: number) {
    super(409, 'CONFLICT', message)
    this.name = 'ConflictError'
    this.currentRevision = currentRevision
  }
}

/** 字段、区块、富文本或分页参数未通过校验（API 422）。 */
export class ValidationError extends RepositoryError {
  constructor(message: string) {
    super(422, 'VALIDATION_ERROR', message)
    this.name = 'ValidationError'
  }
}

export class NotFoundError extends RepositoryError {
  constructor(message: string) {
    super(404, 'NOT_FOUND', message)
    this.name = 'NotFoundError'
  }
}

/** 文件头不是契约允许的媒体类型（API 415）。 */
export class UnsupportedMediaTypeError extends RepositoryError {
  constructor(message: string) {
    super(415, 'UNSUPPORTED_MEDIA_TYPE', message)
    this.name = 'UnsupportedMediaTypeError'
  }
}

/** 上传文件超过 CMS_UPLOAD_MAX_BYTES（API 413）。 */
export class PayloadTooLargeError extends RepositoryError {
  constructor(message: string) {
    super(413, 'PAYLOAD_TOO_LARGE', message)
    this.name = 'PayloadTooLargeError'
  }
}

/** 媒体仍被页面或文章引用；删除返回 409 并携带引用来源。 */
export class MediaReferencedError extends ConflictError {
  readonly references: readonly string[]

  constructor(references: readonly string[]) {
    super(`媒体仍被引用，不能删除：${references.join('、')}`)
    this.name = 'MediaReferencedError'
    this.references = references
  }
}

export function isRepositoryError(error: unknown): error is RepositoryError {
  return error instanceof RepositoryError
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

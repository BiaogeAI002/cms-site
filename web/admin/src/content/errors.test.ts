import { describe, expect, it } from 'vitest'
import {
  ConflictError,
  MediaReferencedError,
  NotFoundError,
  PayloadTooLargeError,
  RepositoryError,
  UnsupportedMediaTypeError,
  ValidationError,
  errorMessage,
  isRepositoryError,
} from './errors'

describe('仓库错误类型', () => {
  it('映射契约状态码与错误码', () => {
    expect(new ConflictError('冲突', 3)).toMatchObject({ status: 409, code: 'CONFLICT', currentRevision: 3 })
    expect(new ValidationError('校验失败')).toMatchObject({ status: 422, code: 'VALIDATION_ERROR' })
    expect(new NotFoundError('缺失')).toMatchObject({ status: 404, code: 'NOT_FOUND' })
    expect(new UnsupportedMediaTypeError('类型不符')).toMatchObject({
      status: 415,
      code: 'UNSUPPORTED_MEDIA_TYPE',
    })
    expect(new PayloadTooLargeError('过大')).toMatchObject({ status: 413, code: 'PAYLOAD_TOO_LARGE' })
    expect(new MediaReferencedError(['文章 A']).references).toEqual(['文章 A'])
  })

  it('识别仓库错误并提取任意错误消息', () => {
    expect(isRepositoryError(new ConflictError('x'))).toBe(true)
    expect(isRepositoryError(new Error('x'))).toBe(false)
    expect(errorMessage(new Error('boom'))).toBe('boom')
    expect(errorMessage('plain')).toBe('plain')
    expect(RepositoryError.prototype).toBeDefined()
  })
})

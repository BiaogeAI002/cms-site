import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  PayloadTooLargeError,
  UnsupportedMediaTypeError,
  ValidationError,
} from './errors'
import {
  ALLOWED_MEDIA_MIMES,
  assertUploadInspection,
  detectMediaMime,
  formatBytes,
  inspectMediaDescriptor,
  inspectMediaFile,
  isImageMedia,
  isPdfMedia,
  readFileBytes,
  sha256Hex,
  type Media,
  type MediaDescriptor,
} from './media'

const PNG_HEAD = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0, 0, 0, 0, 0])
const JPEG_HEAD = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0])
const GIF87_HEAD = new Uint8Array([...'GIF87a'].map((char) => char.charCodeAt(0)))
const GIF89_HEAD = new Uint8Array([...'GIF89a'].map((char) => char.charCodeAt(0)))
const WEBP_HEAD = new Uint8Array([
  ...'RIFF'.split('').map((char) => char.charCodeAt(0)),
  0,
  0,
  0,
  0,
  ...'WEBP'.split('').map((char) => char.charCodeAt(0)),
  0,
  0,
  0,
  0,
])
const PDF_HEAD = new Uint8Array([...'%PDF-1.4'].map((char) => char.charCodeAt(0)))
const HTML_HEAD = new Uint8Array([...'<html>'.split('').map((char) => char.charCodeAt(0))])

function descriptor(overrides: Partial<MediaDescriptor> = {}): MediaDescriptor {
  return {
    filename: 'cover.png',
    sizeBytes: 16,
    declaredType: 'image/png',
    head: PNG_HEAD,
    ...overrides,
  }
}

function media(overrides: Partial<Media> = {}): Media {
  return {
    id: 'media-1',
    site_id: 'site-1',
    filename: 'cover.png',
    mime_type: 'image/png',
    size_bytes: 16,
    width: 320,
    height: 180,
    url: 'https://cdn.example.com/cover.png',
    alt_text: null,
    sha256: 'a'.repeat(64),
    created_at: '2026-11-01T00:00:00.000Z',
    revision: 1,
    ...overrides,
  }
}

describe('magic number 判定', () => {
  it('识别契约允许的五种类型', () => {
    expect(detectMediaMime(PNG_HEAD)).toBe('image/png')
    expect(detectMediaMime(JPEG_HEAD)).toBe('image/jpeg')
    expect(detectMediaMime(GIF87_HEAD)).toBe('image/gif')
    expect(detectMediaMime(GIF89_HEAD)).toBe('image/gif')
    expect(detectMediaMime(WEBP_HEAD)).toBe('image/webp')
    expect(detectMediaMime(PDF_HEAD)).toBe('application/pdf')
    expect(ALLOWED_MEDIA_MIMES).toEqual([
      'image/jpeg',
      'image/png',
      'image/webp',
      'image/gif',
      'application/pdf',
    ])
  })

  it('拒绝 SVG/HTML、过短与随机内容', () => {
    expect(detectMediaMime(HTML_HEAD)).toBeUndefined()
    expect(
      detectMediaMime(new Uint8Array([...'<svg xmlns="http://www.w3.org/2000/svg">'].map((c) => c.charCodeAt(0)))),
    ).toBeUndefined()
    expect(detectMediaMime(new Uint8Array([0x89]))).toBeUndefined()
    expect(detectMediaMime(new Uint8Array())).toBeUndefined()
  })
})

describe('上传前预检', () => {
  it('合法 PNG 返回检测类型且无错误', () => {
    const result = inspectMediaDescriptor(descriptor())

    expect(result).toMatchObject({
      filename: 'cover.png',
      sizeBytes: 16,
      mime: 'image/png',
      declaredMismatch: false,
      error: undefined,
    })
  })

  it('声明类型与文件头不一致时给出提示但继续按文件头处理', () => {
    const result = inspectMediaDescriptor(descriptor({ declaredType: 'image/jpeg' }))

    expect(result.mime).toBe('image/png')
    expect(result.declaredMismatch).toBe(true)
    expect(result.error).toBeUndefined()
    expect(inspectMediaDescriptor(descriptor({ declaredType: 'application/octet-stream' })).declaredMismatch).toBe(false)
  })

  it('拒绝路径穿越、控制字符与空文件名', () => {
    expect(inspectMediaDescriptor(descriptor({ filename: '../evil.png' })).error).toMatchObject({
      status: 422,
      code: 'VALIDATION_ERROR',
    })
    expect(inspectMediaDescriptor(descriptor({ filename: 'a/b.png' })).error?.status).toBe(422)
    expect(inspectMediaDescriptor(descriptor({ filename: 'a\\b.png' })).error?.status).toBe(422)
    expect(inspectMediaDescriptor(descriptor({ filename: 'a\u0001.png' })).error?.status).toBe(422)
    expect(inspectMediaDescriptor(descriptor({ filename: '' })).error?.status).toBe(422)
  })

  it('拒绝空文件、超过上限与不支持的类型', () => {
    expect(inspectMediaDescriptor(descriptor({ sizeBytes: 0 })).error?.message).toContain('空文件')
    expect(inspectMediaDescriptor(descriptor({ sizeBytes: 11 }), 10)).toMatchObject({
      error: { status: 413, code: 'PAYLOAD_TOO_LARGE' },
    })
    expect(inspectMediaDescriptor(descriptor({ head: HTML_HEAD }))).toMatchObject({
      error: { status: 415, code: 'UNSUPPORTED_MEDIA_TYPE' },
    })
  })

  it('读取真实 File 的文件头与完整字节', async () => {
    const file = new File([PNG_HEAD, new Uint8Array([1, 2, 3])], 'cover.png', { type: 'image/png' })
    const result = await inspectMediaFile(file)

    expect(result.mime).toBe('image/png')
    expect(result.sizeBytes).toBe(19)
    expect((await readFileBytes(file)).length).toBe(19)
  })

  it('把预检错误映射为带状态码的异常', () => {
    const tooLarge = inspectMediaDescriptor(descriptor({ sizeBytes: 11 }), 10)
    const unsupported = inspectMediaDescriptor(descriptor({ head: HTML_HEAD }))
    const invalid = inspectMediaDescriptor(descriptor({ filename: '../x.png' }))

    expect(() => assertUploadInspection(tooLarge)).toThrow(PayloadTooLargeError)
    expect(() => assertUploadInspection(unsupported)).toThrow(UnsupportedMediaTypeError)
    expect(() => assertUploadInspection(invalid)).toThrow(ValidationError)
    expect(assertUploadInspection(inspectMediaDescriptor(descriptor()))).toBe('image/png')
  })

  it('Blob 不支持 arrayBuffer 时退回 FileReader 读取', async () => {
    const blob = new Blob([PNG_HEAD])
    Object.defineProperty(blob, 'arrayBuffer', { value: undefined, configurable: true })

    expect((await readFileBytes(blob as File)).length).toBe(PNG_HEAD.length)
  })

  it('无法读取文件内容时抛出校验错误', async () => {
    const blob = new Blob([PNG_HEAD])
    Object.defineProperty(blob, 'arrayBuffer', { value: undefined, configurable: true })

    class StringResultReader {
      result: unknown = 'not-buffer'
      onload: (() => void) | null = null
      onerror: (() => void) | null = null
      readAsArrayBuffer(): void {
        this.onload?.()
      }
    }
    vi.stubGlobal('FileReader', StringResultReader)
    await expect(readFileBytes(blob as File)).rejects.toThrow('读取文件内容失败')

    class ErrorReader {
      onload: (() => void) | null = null
      onerror: (() => void) | null = null
      readAsArrayBuffer(): void {
        this.onerror?.()
      }
    }
    vi.stubGlobal('FileReader', ErrorReader)
    await expect(readFileBytes(blob as File)).rejects.toThrow('读取文件内容失败')

    vi.stubGlobal('FileReader', undefined)
    await expect(readFileBytes(blob as File)).rejects.toBeInstanceOf(ValidationError)
  })

  it('计算 SHA-256 并格式化大小', async () => {
    const digest = await sha256Hex(new TextEncoder().encode('abc'))
    expect(digest).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')

    expect(formatBytes(512)).toBe('512 B')
    expect(formatBytes(2048)).toBe('2.0 KB')
    expect(formatBytes(2 * 1024 * 1024)).toBe('2.0 MB')
  })

  it('按 mime 判断图片与 PDF', () => {
    expect(isImageMedia(media())).toBe(true)
    expect(isImageMedia(media({ mime_type: 'application/pdf' }))).toBe(false)
    expect(isPdfMedia(media({ mime_type: 'application/pdf' }))).toBe(true)
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
})

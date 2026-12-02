import type { ApiComponents } from '@cms/api-client'
import { PayloadTooLargeError, UnsupportedMediaTypeError, ValidationError } from './errors'

export type Media = ApiComponents['schemas']['Media']
export type MediaList = ApiComponents['schemas']['MediaList']
export type MediaMimeType = Media['mime_type']
export type MediaKind = 'image' | 'document'

/** 与契约 API-040 一致：只接受 JPEG/PNG/WebP/GIF/PDF，禁止 SVG 与可执行文件。 */
export const ALLOWED_MEDIA_MIMES: readonly MediaMimeType[] = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'application/pdf',
]

/** 默认 10 MiB，对应 CMS_UPLOAD_MAX_BYTES；mock 仓库可在测试中覆盖。 */
export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024

/** 文件头判定只读取前 16 字节，足够覆盖 GIF/WEBP/PDF 的签名。 */
const SIGNATURE_BYTES = 16

function ascii(bytes: Uint8Array, offset: number, length: number): string {
  return String.fromCharCode(...bytes.subarray(offset, offset + length))
}

function containsControlCharacter(value: string): boolean {
  return [...value].some((character) => {
    const code = character.codePointAt(0) ?? 0
    return code <= 0x1f || code === 0x7f
  })
}

function startsWith(bytes: Uint8Array, signature: readonly number[]): boolean {
  return signature.every((byte, index) => bytes[index] === byte)
}

/**
 * 按 magic number 判定真实类型，与契约一致：不信任扩展名与 Content-Type。
 * 无法识别时返回 undefined，由调用方按 415 拒绝。
 */
export function detectMediaMime(bytes: Uint8Array): MediaMimeType | undefined {
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png'
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return 'image/jpeg'
  if (ascii(bytes, 0, 6) === 'GIF87a' || ascii(bytes, 0, 6) === 'GIF89a') return 'image/gif'
  if (ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 4) === 'WEBP') return 'image/webp'
  if (ascii(bytes, 0, 5) === '%PDF-') return 'application/pdf'
  return undefined
}

const INVALID_FILENAME = /[/\\]/

export interface MediaDescriptor {
  readonly filename: string
  readonly sizeBytes: number
  readonly declaredType?: string
  readonly head: Uint8Array
}

export interface MediaInspectionError {
  readonly status: number
  readonly code: 'VALIDATION_ERROR' | 'UNSUPPORTED_MEDIA_TYPE' | 'PAYLOAD_TOO_LARGE'
  readonly message: string
}

export interface MediaUploadInspection {
  readonly filename: string
  readonly sizeBytes: number
  readonly mime: MediaMimeType | undefined
  /** 浏览器声明的 Content-Type 与实际文件头不一致时提示，但按文件头存储。 */
  readonly declaredMismatch: boolean
  readonly error: MediaInspectionError | undefined
}

/**
 * 上传前/上传时的统一校验。前端先跑一次给即时提示，mock 仓库再跑一次模拟
 * 服务端复验；M4 真实 API 的 413/415/422 映射到相同的错误码。
 */
export function inspectMediaDescriptor(
  descriptor: MediaDescriptor,
  maxBytes: number = MAX_UPLOAD_BYTES,
): MediaUploadInspection {
  const { filename, sizeBytes, declaredType, head } = descriptor
  const base = { filename, sizeBytes, mime: detectMediaMime(head) }

  if (
    filename.length === 0 ||
    filename.includes('..') ||
    INVALID_FILENAME.test(filename) ||
    containsControlCharacter(filename)
  ) {
    return {
      ...base,
      declaredMismatch: false,
      error: {
        status: 422,
        code: 'VALIDATION_ERROR',
        message: '文件名包含路径穿越字符或控制字符，已拒绝上传',
      },
    }
  }

  if (sizeBytes === 0) {
    return {
      ...base,
      declaredMismatch: false,
      error: { status: 422, code: 'VALIDATION_ERROR', message: '不能上传空文件' },
    }
  }

  if (sizeBytes > maxBytes) {
    return {
      ...base,
      declaredMismatch: false,
      error: {
        status: 413,
        code: 'PAYLOAD_TOO_LARGE',
        message: `文件大小 ${formatBytes(sizeBytes)} 超过上限 ${formatBytes(maxBytes)}`,
      },
    }
  }

  if (!base.mime) {
    return {
      ...base,
      declaredMismatch: false,
      error: {
        status: 415,
        code: 'UNSUPPORTED_MEDIA_TYPE',
        message: '文件头不是允许的类型（仅支持 JPEG/PNG/WebP/GIF/PDF），已拒绝上传',
      },
    }
  }

  const declaredMismatch =
    typeof declaredType === 'string' &&
    declaredType.length > 0 &&
    declaredType !== 'application/octet-stream' &&
    declaredType !== base.mime

  return { ...base, declaredMismatch, error: undefined }
}

async function readFileHead(file: File, length: number = SIGNATURE_BYTES): Promise<Uint8Array> {
  return readBlobBytes(file.slice(0, length))
}

async function readBlobBytes(blob: Blob): Promise<Uint8Array> {
  if (typeof blob.arrayBuffer === 'function') {
    return new Uint8Array(await blob.arrayBuffer())
  }
  if (typeof FileReader === 'undefined') {
    throw new ValidationError('当前环境无法读取文件内容')
  }
  return new Promise<Uint8Array>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      if (reader.result instanceof ArrayBuffer) resolve(new Uint8Array(reader.result))
      else reject(new ValidationError('读取文件内容失败'))
    }
    reader.onerror = () => reject(new ValidationError('读取文件内容失败'))
    reader.readAsArrayBuffer(blob)
  })
}

export async function readFileBytes(file: File): Promise<Uint8Array> {
  return readBlobBytes(file)
}

export async function inspectMediaFile(
  file: File,
  maxBytes: number = MAX_UPLOAD_BYTES,
): Promise<MediaUploadInspection> {
  const head = await readFileHead(file)
  return inspectMediaDescriptor(
    { filename: file.name, sizeBytes: file.size, declaredType: file.type, head },
    maxBytes,
  )
}

export function assertUploadInspection(inspection: MediaUploadInspection): MediaMimeType {
  if (inspection.error) {
    if (inspection.error.code === 'PAYLOAD_TOO_LARGE') {
      throw new PayloadTooLargeError(inspection.error.message)
    }
    if (inspection.error.code === 'UNSUPPORTED_MEDIA_TYPE') {
      throw new UnsupportedMediaTypeError(inspection.error.message)
    }
    throw new ValidationError(inspection.error.message)
  }
  if (!inspection.mime) throw new UnsupportedMediaTypeError('无法识别媒体文件类型')
  return inspection.mime
}

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const subtle = globalThis.crypto?.subtle
  if (!subtle) throw new ValidationError('当前环境不支持 SHA-256 校验，已拒绝上传')
  // 复制到独立的 ArrayBuffer，避免 SharedArrayBuffer 在 TS DOM 类型中不满足 BufferSource。
  const data = new Uint8Array(bytes.byteLength)
  data.set(bytes)
  const digest = await subtle.digest('SHA-256', data)
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

export function formatBytes(sizeBytes: number): string {
  if (sizeBytes < 1024) return `${sizeBytes} B`
  if (sizeBytes < 1024 * 1024) return `${(sizeBytes / 1024).toFixed(1)} KB`
  return `${(sizeBytes / (1024 * 1024)).toFixed(1)} MB`
}

export function isImageMedia(media: Media): boolean {
  return media.mime_type.startsWith('image/')
}

export function isPdfMedia(media: Media): boolean {
  return media.mime_type === 'application/pdf'
}

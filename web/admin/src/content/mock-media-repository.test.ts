import { afterEach, describe, expect, it, vi } from 'vitest'
import { DEMO_MEDIA, DEMO_MEDIA_REFERENCES } from './demo-content'
import {
  MediaReferencedError,
  NotFoundError,
  PayloadTooLargeError,
  UnsupportedMediaTypeError,
  ValidationError,
} from './errors'
import { createMockMediaRepository, type MockMediaRepositoryOptions } from './mock-media-repository'
import { createMediaReferenceStore } from './media-references'

const PNG_BYTES = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
])
const HTML_BYTES = new TextEncoder().encode('<html>not an image</html>')

function createRepository(overrides: MockMediaRepositoryOptions = {}) {
  const referenceStore =
    overrides.referenceStore ?? createMediaReferenceStore(DEMO_MEDIA_REFERENCES)
  const repository = createMockMediaRepository(DEMO_MEDIA, {
    siteId: 'site-main',
    referenceStore,
    idFactory: () => 'new-media-id',
    now: () => new Date('2026-12-01T00:00:00.000Z'),
    urlForUpload: (_file, id) => `https://cdn.example.com/${id}`,
    ...overrides,
  })
  return { repository, referenceStore }
}

describe('mock 媒体仓库列表', () => {
  it('按创建时间倒序返回全部媒体', async () => {
    const { repository } = createRepository()
    const result = await repository.list()

    expect(result.pagination).toEqual({ page: 1, page_size: 20, total: 4, total_pages: 1 })
    expect(result.items[0]?.id).toBe(DEMO_MEDIA[0]!.id)
  })

  it('按 kind、关键词筛选并分页', async () => {
    const { repository } = createRepository()

    expect((await repository.list({ kind: 'image' })).items).toHaveLength(3)
    expect((await repository.list({ kind: 'document' })).items).toEqual([
      expect.objectContaining({ id: DEMO_MEDIA[2]!.id }),
    ])
    expect((await repository.list({ q: 'brand' })).items).toHaveLength(1)
    expect((await repository.list({ q: '不存在' })).items).toHaveLength(0)
    expect((await repository.list({ page: 2, page_size: 3 })).items).toHaveLength(1)

    await expect(repository.list({ page: 0 })).rejects.toBeInstanceOf(ValidationError)
    await expect(repository.list({ page_size: 0 })).rejects.toBeInstanceOf(ValidationError)
    await expect(repository.list({ q: 'a'.repeat(201) })).rejects.toBeInstanceOf(ValidationError)
  })

  it('按 id 返回副本或 undefined', async () => {
    const { repository } = createRepository()
    const media = await repository.get(DEMO_MEDIA[3]!.id)

    expect(media?.filename).toBe(DEMO_MEDIA[3]!.filename)
    if (media) media.filename = 'local.png'
    expect((await repository.get(DEMO_MEDIA[3]!.id))?.filename).toBe(DEMO_MEDIA[3]!.filename)
    expect(await repository.get('missing')).toBeUndefined()
  })

  it('返回媒体引用来源', () => {
    const { repository } = createRepository()
    expect(repository.references(DEMO_MEDIA[0]!.id)).toEqual(['文章《区块化内容运营的五个实践》封面'])
    expect(repository.references(DEMO_MEDIA[3]!.id)).toEqual([])
  })
})

describe('mock 媒体仓库上传', () => {
  it('按文件头判定类型、计算校验和并保存替代文本', async () => {
    const { repository } = createRepository()
    const file = new File([PNG_BYTES], 'cover.png', { type: 'image/png' })
    const media = await repository.upload({ file, altText: ' 替代文本 ' })

    expect(media).toMatchObject({
      id: 'new-media-id',
      site_id: 'site-main',
      filename: 'cover.png',
      mime_type: 'image/png',
      size_bytes: PNG_BYTES.length,
      width: null,
      height: null,
      url: 'https://cdn.example.com/new-media-id',
      alt_text: '替代文本',
      revision: 1,
      created_at: '2026-12-01T00:00:00.000Z',
    })
    expect(media.sha256).toMatch(/^[a-f0-9]{64}$/)
    expect((await repository.list()).pagination.total).toBe(5)
  })

  it('服务端复验：声明图片但文件头是 HTML 时按 415 拒绝', async () => {
    const { repository } = createRepository()
    const file = new File([HTML_BYTES], 'fake.png', { type: 'image/png' })

    await expect(repository.upload({ file })).rejects.toBeInstanceOf(UnsupportedMediaTypeError)
  })

  it('拒绝超限文件、路径穿越文件名与过长替代文本', async () => {
    const { repository } = createRepository({ maxBytes: 10 })

    await expect(
      repository.upload({ file: new File([PNG_BYTES], 'big.png', { type: 'image/png' }) }),
    ).rejects.toBeInstanceOf(PayloadTooLargeError)

    await expect(
      repository.upload({ file: new File([PNG_BYTES], '../evil.png', { type: 'image/png' }) }),
    ).rejects.toBeInstanceOf(ValidationError)

    const { repository: defaultRepository } = createRepository()
    await expect(
      defaultRepository.upload({
        file: new File([PNG_BYTES], 'cover.png', { type: 'image/png' }),
        altText: 'a'.repeat(201),
      }),
    ).rejects.toBeInstanceOf(ValidationError)
  })

  it('未注入 urlForUpload 时使用 object URL；object URL 不可用则退回 mock 路径', async () => {
    const { repository } = createRepository({ urlForUpload: undefined })
    const file = new File([PNG_BYTES], 'cover.png', { type: 'image/png' })
    const createObjectURL = vi
      .spyOn(URL, 'createObjectURL')
      .mockReturnValue('blob:mock-object-url')

    const objectUrl = await repository.upload({ file })
    expect(objectUrl.url).toBe('blob:mock-object-url')

    createObjectURL.mockImplementation(() => {
      throw new Error('object url blocked')
    })
    const fallback = await repository.upload({ file })
    expect(fallback.url).toContain('/media/mock/new-media-id/cover.png')
  })

  it('声明类型与文件头不一致时仍按文件头存储', async () => {
    const { repository } = createRepository()
    const media = await repository.upload({
      file: new File([PNG_BYTES], 'cover.bin', { type: 'application/octet-stream' }),
    })

    expect(media.mime_type).toBe('image/png')
  })
})

describe('mock 媒体仓库删除', () => {
  it('被文章/页面引用时返回 409 且保留媒体', async () => {
    const { repository } = createRepository()

    await expect(repository.delete(DEMO_MEDIA[0]!.id)).rejects.toMatchObject({
      status: 409,
      code: 'CONFLICT',
      references: ['文章《区块化内容运营的五个实践》封面'],
    })
    expect(await repository.get(DEMO_MEDIA[0]!.id)).toBeDefined()
  })

  it('未被引用时删除成功，缺失媒体返回 404', async () => {
    const { repository } = createRepository()

    await repository.delete(DEMO_MEDIA[3]!.id)
    expect(await repository.get(DEMO_MEDIA[3]!.id)).toBeUndefined()
    expect((await repository.list()).pagination.total).toBe(3)

    await expect(repository.delete('missing')).rejects.toBeInstanceOf(NotFoundError)
  })

  it('引用异常包含来源信息', () => {
    const error = new MediaReferencedError(['页面《首页》图片区块'])
    expect(error.status).toBe(409)
    expect(error.message).toContain('页面《首页》图片区块')
  })
})

afterEach(() => {
  vi.restoreAllMocks()
})

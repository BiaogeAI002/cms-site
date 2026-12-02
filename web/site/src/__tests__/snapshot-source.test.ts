import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { resolveSnapshotSource, SnapshotSourceError } from '../data/snapshot-source'

const demoPath = '/repo/web/site/fixtures/demo-release.json'

function createReader(result: string | Error = '{"demo":true}') {
  return vi.fn((filePath: string) => {
    if (result instanceof Error) throw result
    return `${result}:${filePath}`
  })
}

describe('构建期发布快照来源', () => {
  it('配置了 CMS_SITE_SNAPSHOT 时读取真实快照', () => {
    const readTextFile = createReader('{"real":true}')

    const source = resolveSnapshotSource({
      command: 'build',
      configuredPath: ' /data/release.json ',
      allowDemoSnapshot: false,
      demoSnapshotPath: demoPath,
      cwd: '/work',
      readTextFile,
    })

    expect(source).toBe('{"real":true}:/data/release.json')
    expect(readTextFile).toHaveBeenCalledWith('/data/release.json')
  })

  it('生产构建缺少快照时 fail-fast，不回退演示数据', () => {
    const readTextFile = createReader()

    expect(() =>
      resolveSnapshotSource({
        command: 'build',
        allowDemoSnapshot: false,
        demoSnapshotPath: demoPath,
        readTextFile,
      }),
    ).toThrow(SnapshotSourceError)
    expect(() =>
      resolveSnapshotSource({
        command: 'build',
        allowDemoSnapshot: false,
        demoSnapshotPath: demoPath,
        readTextFile,
      }),
    ).toThrow(/CMS_SITE_SNAPSHOT/)
    expect(readTextFile).not.toHaveBeenCalled()
  })

  it('显式允许演示快照的构建与开发服务器使用 fixtures', () => {
    const readTextFile = createReader('{"demo":true}')

    expect(
      resolveSnapshotSource({
        command: 'build',
        allowDemoSnapshot: true,
        demoSnapshotPath: demoPath,
        readTextFile,
      }),
    ).toContain(demoPath)
    expect(
      resolveSnapshotSource({
        command: 'serve',
        allowDemoSnapshot: false,
        demoSnapshotPath: demoPath,
        readTextFile,
      }),
    ).toContain(demoPath)
  })

  it('未注入读取函数时使用文件系统读取', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'cms-site-source-'))
    const filePath = path.join(dir, 'release.json')
    await writeFile(filePath, '{"real":true}', 'utf8')

    try {
      expect(
        resolveSnapshotSource({
          command: 'build',
          configuredPath: filePath,
          allowDemoSnapshot: false,
          demoSnapshotPath: path.join(dir, 'missing.json'),
        }),
      ).toBe('{"real":true}')
      expect(() =>
        resolveSnapshotSource({
          command: 'serve',
          allowDemoSnapshot: true,
          demoSnapshotPath: path.join(dir, 'missing.json'),
        }),
      ).toThrow(/无法读取演示快照/)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('快照文件读取失败时给出明确错误', () => {
    expect(() =>
      resolveSnapshotSource({
        command: 'build',
        configuredPath: '/missing.json',
        allowDemoSnapshot: false,
        demoSnapshotPath: demoPath,
        readTextFile: createReader(new Error('ENOENT')),
      }),
    ).toThrow(/无法读取发布快照 \/missing\.json/)

    expect(() =>
      resolveSnapshotSource({
        command: 'serve',
        allowDemoSnapshot: true,
        demoSnapshotPath: demoPath,
        readTextFile: createReader(new Error('ENOENT')),
      }),
    ).toThrow(/无法读取演示快照/)
  })
})

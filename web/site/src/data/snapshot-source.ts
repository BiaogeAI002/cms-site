import { readFileSync } from 'node:fs'
import path from 'node:path'

export type SnapshotBuildCommand = 'build' | 'serve'

export interface SnapshotSourceOptions {
  /** Vite 命令：只有 build 需要真实发布快照，serve（本地开发）允许演示数据。 */
  readonly command: SnapshotBuildCommand
  /** `CMS_SITE_SNAPSHOT` 原始值；相对路径按 cwd 解析。 */
  readonly configuredPath?: string
  /** 显式允许演示快照，供 CI/本地演示构建使用；生产发布构建不得设置。 */
  readonly allowDemoSnapshot: boolean
  readonly demoSnapshotPath: string
  readonly cwd?: string
  readonly readTextFile?: (filePath: string) => string
}

export class SnapshotSourceError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'SnapshotSourceError'
  }
}

/**
 * 选择构建期发布快照来源。
 *
 * 生产构建（vite build）缺少 `CMS_SITE_SNAPSHOT` 时直接失败，避免把仓库演示内容
 * 当真实站点发布；只有显式 `CMS_SITE_ALLOW_DEMO_SNAPSHOT=true` 的演示构建与
 * 本地开发服务器才回退到 fixtures/demo-release.json。
 */
export function resolveSnapshotSource(options: SnapshotSourceOptions): string {
  const readTextFile = options.readTextFile ?? ((filePath: string) => readFileSync(filePath, 'utf8'))
  const configured = options.configuredPath?.trim()

  if (configured) {
    const filePath = path.resolve(options.cwd ?? process.cwd(), configured)
    try {
      return readTextFile(filePath)
    } catch (error) {
      throw new SnapshotSourceError(`无法读取发布快照 ${filePath}`, { cause: error })
    }
  }

  if (options.command === 'build' && !options.allowDemoSnapshot) {
    throw new SnapshotSourceError(
      '生产构建缺少 CMS_SITE_SNAPSHOT：请指向 M3 发布批次导出的内容快照；' +
        '仅本地/CI 演示构建可设置 CMS_SITE_ALLOW_DEMO_SNAPSHOT=true 使用内置演示快照。',
    )
  }

  try {
    return readTextFile(options.demoSnapshotPath)
  } catch (error) {
    throw new SnapshotSourceError(`无法读取演示快照 ${options.demoSnapshotPath}`, { cause: error })
  }
}

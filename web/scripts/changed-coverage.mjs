import { execFileSync } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * 变更行覆盖率（diff coverage）：只统计本次相对 base 分支新增/修改的可执行行。
 *
 * 用法：pnpm test:coverage && pnpm coverage:changed [--base=<ref>] [--threshold=90]
 * - base 默认取 CI_BASE_SHA（PR 事件）或 origin/main；CI 必须 fetch-depth: 0
 *   或显式 fetch 目标分支，保证 origin/main 可作为 diff 基线。
 * - 依赖 vitest 生成的 web/coverage/coverage-final.json（json reporter）。
 */
const webDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const repoRoot = path.resolve(webDir, '..')

function readArg(name, fallback) {
  const prefix = `--${name}=`
  const arg = process.argv.slice(2).find((item) => item.startsWith(prefix))
  return arg ? arg.slice(prefix.length) : fallback
}

const defaultBase = process.env.GITHUB_BASE_REF ? `origin/${process.env.GITHUB_BASE_REF}` : 'origin/main'
const requestedBase = readArg('base', process.env.CI_BASE_SHA || defaultBase)
const threshold = Number(readArg('threshold', '90'))

function resolveBase(ref) {
  try {
    return revParse(ref)
  } catch {
    // actions/checkout 通常已用 fetch-depth: 0 拉取 origin/main；这里兜底显式 fetch，
    // 避免 PR checkout 未创建 remote-tracking 分支时 coverage:changed 误失败。
    if (ref === 'origin/main') {
      try {
        execFileSync('git', ['fetch', '--no-tags', 'origin', 'main'], {
          cwd: repoRoot,
          stdio: 'ignore',
        })
        return revParse(ref)
      } catch {
        // 继续走下面的明确报错。
      }
    }
    console.error(
      `[changed-coverage] 无法解析基线 ${ref}。CI 请使用 fetch-depth: 0，或先执行 ` +
        `git fetch origin main；也可通过 --base=<sha> 或 CI_BASE_SHA 指定。`,
    )
    process.exit(1)
  }
}

function revParse(ref) {
  return execFileSync('git', ['rev-parse', '--verify', `${ref}^{commit}`], {
    cwd: repoRoot,
    encoding: 'utf8',
  }).trim()
}

const base = resolveBase(requestedBase)
const targetPaths = [
  'web/packages/blocks',
  'web/packages/ui',
  'web/admin/src/editor',
  'web/admin/src/views/PageEditorView.vue',
  'web/site/src/App.vue',
  'web/site/src/demo-page.ts',
]

const coveragePath = path.join(webDir, 'coverage/coverage-final.json')
let coverage
try {
  coverage = JSON.parse(await readFile(coveragePath, 'utf8'))
} catch {
  console.error(`[changed-coverage] 缺少 ${coveragePath}；请先执行 pnpm test:coverage`)
  process.exit(1)
}

// 解析 `git diff --unified=0` 的 hunk，得到新增/修改后的行号集合（不包含删除行）。
const diff = execFileSync(
  'git',
  ['diff', '--unified=0', '--no-color', base, '--', ...targetPaths],
  { cwd: repoRoot, encoding: 'utf8' },
)

/** @type {Map<string, Set<number>>} */
const changedLinesByFile = new Map()
let currentFile = ''

for (const line of diff.split('\n')) {
  if (line.startsWith('+++ b/')) {
    currentFile = line.slice('+++ b/'.length)
    if (!changedLinesByFile.has(currentFile)) changedLinesByFile.set(currentFile, new Set())
    continue
  }
  if (!currentFile || !line.startsWith('@@')) continue

  const match = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/.exec(line)
  if (!match) continue
  const start = Number(match[1])
  const count = match[2] === undefined ? 1 : Number(match[2])
  if (count === 0) continue

  for (let lineNumber = start; lineNumber < start + count; lineNumber += 1) {
    changedLinesByFile.get(currentFile).add(lineNumber)
  }
}

// coverage 的键是绝对路径；转成仓库相对路径与 diff 对齐。
const coverageByFile = new Map()
for (const data of Object.values(coverage)) {
  const relative = path.relative(repoRoot, data.path).split(path.sep).join('/')
  coverageByFile.set(relative, data)
}

let coveredLines = 0
let executableLines = 0
const rows = []

for (const [file, changedLines] of [...changedLinesByFile.entries()].sort()) {
  if (changedLines.size === 0) continue
  const data = coverageByFile.get(file)
  if (!data) continue

  const lineHits = new Map()
  for (const [statementId, location] of Object.entries(data.statementMap)) {
    const hit = (data.s[statementId] ?? 0) > 0
    for (let lineNumber = location.start.line; lineNumber <= location.end.line; lineNumber += 1) {
      if (!changedLines.has(lineNumber)) continue
      lineHits.set(lineNumber, (lineHits.get(lineNumber) ?? false) || hit)
    }
  }

  let fileTotal = 0
  let fileCovered = 0
  for (const hit of lineHits.values()) {
    fileTotal += 1
    if (hit) fileCovered += 1
  }
  if (fileTotal === 0) continue

  executableLines += fileTotal
  coveredLines += fileCovered
  rows.push({ file, total: fileTotal, covered: fileCovered })
}

const percent = executableLines === 0 ? 100 : (coveredLines / executableLines) * 100
console.info(`[changed-coverage] base=${requestedBase} (${base.slice(0, 12)}) threshold=${threshold}%`)
for (const row of rows) {
  console.info(
    `  ${row.file}: ${row.covered}/${row.total} (${((row.covered / row.total) * 100).toFixed(2)}%)`,
  )
}
console.info(
  `[changed-coverage] 变更可执行行：${coveredLines}/${executableLines} = ${percent.toFixed(2)}%`,
)

if (percent < threshold) {
  console.error(`[changed-coverage] 低于阈值 ${threshold}%`)
  process.exit(1)
}

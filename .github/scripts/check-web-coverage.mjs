#!/usr/bin/env node

import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const THRESHOLD = 90
const COMPONENT_ROOTS = ['web/packages/blocks/src/', 'web/packages/ui/src/']
const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
process.chdir(repositoryRoot)
const coverageRoot = path.resolve('web/coverage')
const summaryPath = path.join(coverageRoot, 'coverage-summary.json')
const detailPath = path.join(coverageRoot, 'coverage-final.json')
const base = process.env.CI_BASE_SHA

if (!base) {
  fail('CI_BASE_SHA 未设置，无法确定需要检查的组件变更范围')
}

const summary = readJson(summaryPath)
const detail = readJson(detailPath)
const changedFiles = changedComponentSources(base)

if (changedFiles.length === 0) {
  printTotal(summary.total)
  console.log('本次变更未修改 web/packages/blocks/src 或 web/packages/ui/src；组件 90% 门槛不适用。')
  process.exit(0)
}

const changedLines = changedLineNumbers(base, changedFiles)
const affectedPackages = new Set(
  changedFiles.map((file) => (file.startsWith('web/packages/blocks/') ? 'blocks' : 'ui')),
)
const failures = []

for (const packageName of affectedPackages) {
  const metrics = packageMetrics(summary, packageName)
  printPackage(packageName, metrics)
  requireThreshold(`${packageName} line`, metrics.lines.pct, failures)
  requireThreshold(`${packageName} branch`, metrics.branches.pct, failures)
}

const changed = changedCoverage(detail, changedLines)
if (changed.statements.total === 0) {
  failures.push('组件源码有变更，但覆盖率报告中找不到对应的可执行语句')
} else {
  const statementPct = percentage(changed.statements.covered, changed.statements.total)
  console.log(
    `changed statements: ${statementPct.toFixed(2)}% ` +
      `(${changed.statements.covered}/${changed.statements.total})`,
  )
  requireThreshold('changed statements', statementPct, failures)
}

if (changed.branches.total > 0) {
  const branchPct = percentage(changed.branches.covered, changed.branches.total)
  console.log(
    `changed branches: ${branchPct.toFixed(2)}% ` +
      `(${changed.branches.covered}/${changed.branches.total})`,
  )
  requireThreshold('changed branches', branchPct, failures)
}

if (failures.length > 0) {
  for (const message of failures) console.error(`覆盖率门禁失败：${message}`)
  process.exit(1)
}

console.log(`Web 组件覆盖率门禁通过：line/branch/changed 均不低于 ${THRESHOLD}%。`)

function readJson(file) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch (error) {
    fail(`无法读取本次覆盖率报告 ${file}: ${error.message}`)
  }
}

function changedComponentSources(baseRevision) {
  const output = git([
    'diff',
    '--name-only',
    '--diff-filter=ACMRT',
    `${baseRevision}...HEAD`,
    '--',
    'web/packages/blocks/src',
    'web/packages/ui/src',
  ])
  return output
    .split('\n')
    .filter(Boolean)
    .filter((file) => COMPONENT_ROOTS.some((root) => file.startsWith(root)))
    .filter((file) => !file.includes('/__tests__/'))
    .filter((file) => /\.(?:ts|vue)$/.test(file))
    .filter((file) => !file.endsWith('.d.ts'))
}

function changedLineNumbers(baseRevision, files) {
  const output = git([
    'diff',
    '--unified=0',
    '--no-color',
    `${baseRevision}...HEAD`,
    '--',
    ...files,
  ])
  const result = new Map()
  let currentFile

  for (const line of output.split('\n')) {
    if (line.startsWith('+++ b/')) {
      currentFile = line.slice(6)
      if (!result.has(currentFile)) result.set(currentFile, new Set())
      continue
    }
    if (!currentFile) continue

    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/.exec(line)
    if (!hunk) continue

    const start = Number(hunk[1])
    const count = Number(hunk[2] ?? 1)
    for (let offset = 0; offset < count; offset += 1) {
      result.get(currentFile).add(start + offset)
    }
  }
  return result
}

function packageMetrics(summary, packageName) {
  const totals = {
    lines: { covered: 0, total: 0 },
    branches: { covered: 0, total: 0 },
  }
  const marker = `/web/packages/${packageName}/`

  for (const [file, metrics] of Object.entries(summary)) {
    if (file === 'total' || !file.replaceAll('\\', '/').includes(marker)) continue
    for (const kind of ['lines', 'branches']) {
      totals[kind].covered += metrics[kind].covered
      totals[kind].total += metrics[kind].total
    }
  }

  return {
    lines: { ...totals.lines, pct: percentage(totals.lines.covered, totals.lines.total) },
    branches: { ...totals.branches, pct: percentage(totals.branches.covered, totals.branches.total) },
  }
}

function changedCoverage(coverage, linesByFile) {
  const result = {
    statements: { covered: 0, total: 0 },
    branches: { covered: 0, total: 0 },
  }

  for (const [relativeFile, changedLines] of linesByFile) {
    if (changedLines.size === 0) continue
    const entry = Object.entries(coverage).find(([absoluteFile]) =>
      absoluteFile.replaceAll('\\', '/').endsWith(`/${relativeFile}`),
    )?.[1]
    if (!entry) continue

    for (const [statementId, location] of Object.entries(entry.statementMap ?? {})) {
      if (!changedLines.has(location.start.line)) continue
      result.statements.total += 1
      if ((entry.s?.[statementId] ?? 0) > 0) result.statements.covered += 1
    }

    for (const [branchId, branch] of Object.entries(entry.branchMap ?? {})) {
      const branchLines = [branch.loc?.start?.line, branch.line].filter(Number.isInteger)
      if (!branchLines.some((line) => changedLines.has(line))) continue
      const hits = entry.b?.[branchId] ?? []
      result.branches.total += hits.length
      result.branches.covered += hits.filter((hit) => hit > 0).length
    }
  }

  return result
}

function printTotal(total) {
  console.log(
    `web baseline: line=${total.lines.pct}% ` +
      `branch=${total.branches.pct}% ` +
      `statements=${total.statements.pct}%`,
  )
}

function printPackage(packageName, metrics) {
  console.log(
    `${packageName}: line=${metrics.lines.pct.toFixed(2)}% ` +
      `branch=${metrics.branches.pct.toFixed(2)}%`,
  )
}

function requireThreshold(label, actual, failures) {
  if (!Number.isFinite(actual) || actual < THRESHOLD) {
    failures.push(`${label} ${actual.toFixed(2)}% 低于 ${THRESHOLD}%`)
  }
}

function percentage(covered, total) {
  return total === 0 ? 0 : (covered * 100) / total
}

function git(arguments_) {
  try {
    return execFileSync('git', arguments_, {
      encoding: 'utf8',
      maxBuffer: 16 * 1024 * 1024,
    }).trim()
  } catch (error) {
    fail(`git ${arguments_.join(' ')} 失败: ${error.message}`)
  }
}

function fail(message) {
  console.error(`覆盖率门禁失败：${message}`)
  process.exit(1)
}

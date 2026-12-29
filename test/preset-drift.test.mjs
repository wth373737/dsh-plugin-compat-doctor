import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { readPatch } from '../lib/yaml-doc.js'
import { checkPresetDrift } from '../lib/checks/preset-drift.js'
import { packageBaseName } from '../lib/similarity.js'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const fixture = (name) => fs.readFileSync(path.join(root, 'fixtures', name), 'utf8')

const officialParsed = readPatch(fixture('official-presets/standard.patch.yml'))
assert.equal(officialParsed.ok, true)
const std = officialParsed.presets.find((p) => p.patchRowId === 'preset-standard')
const runtimePresets = [{
  file: 'standard.patch.yml', patchRowId: std.patchRowId, presetId: std.presetId, order: std.order,
  topLevelIds: std.topLevelIds, allIds: std.allIds,
  rows: std.rows.map(({ id, name, line, depth }) => ({ id, name, line, depth })),
}]
const runtimeNames = [...new Set(std.rows.map((r) => r.name).filter((n) => typeof n === 'string' && n.startsWith('@deepseek-ai/')).map(packageBaseName))]
  .concat(['@deepseek-ai/dsh-persona'])
const knownPackages = { runtime: runtimeNames, profile: [] }
const topRows = std.rows.filter((r) => r.depth === 0)

function userPatchFrom(rows) {
  const lines = ['- id: preset-standard', '  name: "@deepseek-ai/dsh-agent-preset"', '  config:', '    id: standard', '    order: 1', '    plugins:']
  for (const r of rows) {
    lines.push(`      - id: ${r.id}`)
    if (r.name) lines.push(`        name: "${r.name}"`)
  }
  lines.push('')
  return lines.join('\n')
}

test('B2 fixture: preset-standard 缺 tool-cordis / 旧 tool-office → fail 且报 missing/extra/renamed', () => {
  // 模拟 0.2.x 的落后覆盖：没有 tool-cordis、用旧 tool-office 代替 tool-document
  const legacyRows = topRows.filter((r) => r.id !== 'tool-cordis' && r.id !== 'tool-document').map((r) => ({ id: r.id, name: r.name }))
  legacyRows.push({ id: 'tool-office', name: '@deepseek-ai/dsh-tool-office' })
  const userParsed = readPatch(userPatchFrom(legacyRows))
  assert.equal(userParsed.ok, true)
  const out = checkPresetDrift({ userPatchParsed: userParsed, runtimePresets, knownPackages, livePresetPatchIds: ['preset-standard'] })
  assert.equal(out.check.status, 'fail')
  const p = out.data.presets[0]
  assert.equal(p.kind, 'official-override')
  assert.equal(p.aligned, false)
  assert.deepEqual(p.missing, ['tool-cordis'])
  assert.deepEqual(p.extra, [])
  // tool-office → tool-document 被识别为改名（配对）
  assert.equal(p.renamed.some((r) => r.from === 'tool-office' && r.to === 'tool-document'), true)
  // 旧包名 @deepseek-ai/dsh-tool-office 不存在
  assert.equal(p.moduleMissing.some((m) => m.id === 'tool-office' && m.name === '@deepseek-ai/dsh-tool-office'), true)
  assert.equal(out.check.evidence.some((e) => e.includes('tool-cordis')), true)
  assert.equal(out.check.evidence.some((e) => e.includes('tool-office→tool-document')), true)
  assert.equal(out.check.evidence.some((e) => e.includes('dsh-tool-office')), true)
})

test('B2: 只用旧 tool-office（官方有 tool-document 与 tool-cordis）→ missing 两项 + renamed 一项', () => {
  const legacyRows = topRows.filter((r) => r.id !== 'tool-cordis' && r.id !== 'tool-document').map((r) => ({ id: r.id, name: r.name }))
  legacyRows.push({ id: 'tool-office', name: '@deepseek-ai/dsh-tool-office' })
  const userParsed = readPatch(userPatchFrom(legacyRows))
  const out = checkPresetDrift({ userPatchParsed: userParsed, runtimePresets, knownPackages })
  const p = out.data.presets[0]
  // tool-document 被识别为 rename 对（tool-office→tool-document），不计入 unmatched missing
  assert.deepEqual(p.missing, ['tool-cordis'])
  assert.deepEqual(p.extra, [])
  assert.deepEqual(p.renamed, [{ from: 'tool-office', to: 'tool-document', basis: 'rename-casebook' }])
  assert.equal(p.aligned, false)
})

test('B2: 修复后（与官方顶层 id/name 对齐）→ pass', () => {
  const userParsed = readPatch(userPatchFrom(topRows))
  assert.equal(userParsed.ok, true)
  const out = checkPresetDrift({ userPatchParsed: userParsed, runtimePresets, knownPackages, livePresetPatchIds: ['preset-standard'] })
  assert.equal(out.check.status, 'pass')
  assert.equal(out.data.presets[0].aligned, true)
  assert.equal(out.data.presets[0].userTopLevelCount, std.topLevelIds.length)
  assert.equal(out.data.presets[0].officialTopLevelCount, std.topLevelIds.length)
})

test('B2: 自定义 preset 不与官方 diff（仅列出）', () => {
  const userParsed = readPatch('- id: preset-sandbox\n  name: "@deepseek-ai/dsh-agent-preset"\n  config:\n    id: sandbox\n    order: 9\n    plugins:\n      - id: persona\n        name: "@deepseek-ai/dsh-persona"\n      - id: my-only-row\n        name: dsh-engineering-team\n')
  const out = checkPresetDrift({ userPatchParsed: userParsed, runtimePresets, knownPackages: { runtime: runtimeNames, profile: ['dsh-engineering-team'] } })
  assert.equal(out.data.presets.length, 1)
  assert.equal(out.data.presets[0].kind, 'custom')
  assert.equal(out.check.status, 'skip')
  assert.equal(out.check.summary.includes('自定义 preset 1 个仅列出'), true)
})

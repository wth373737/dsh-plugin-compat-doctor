import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { readPatch } from '../lib/yaml-doc.js'
import { lintPatch, lintPresetRefs } from '../lib/checks/patch-lint.js'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const fixture = (name) => fs.readFileSync(path.join(root, 'fixtures', name), 'utf8')
const liveConfigs = JSON.parse(fixture('live-configs.json')).entries
const liveRows = JSON.parse(fixture('live-rows.json'))
const knownPackages = {
  runtime: ['@deepseek-ai/dsh-client-ui-chat', '@deepseek-ai/dsh-agent-preset', '@deepseek-ai/dsh-persona', '@deepseek-ai/dsh-tool-document'],
  profile: ['@linxin666/dsh-win-bash', '@linxin666/dsh-remote-bridge', 'dsh-engineering-team'],
}

test('B1 fixture: 旧 win-bash 行 id dsh-win-bash → fail 且给同 moduleName 候选 web-ui-win-bash', () => {
  const parsed = readPatch(fixture('patch-history-old.yml'))
  assert.equal(parsed.ok, true)
  assert.equal(parsed.overrides.length, 4)
  const out = lintPatch({ patchParsed: parsed, configs: liveConfigs, rows: liveRows, knownPackages })
  assert.equal(out.check.status, 'fail')
  const stale = out.data.items.find((i) => i.id === 'dsh-win-bash')
  assert.equal(stale.status, 'missing-id')
  assert.equal(stale.effective, false)
  const same = stale.candidates.filter((c) => c.why === 'same-moduleName')
  assert.deepEqual(same.map((c) => c.patchId), ['web-ui-win-bash'])
  assert.equal(same[0].name, '@linxin666/dsh-win-bash')
  assert.equal(out.check.suggestion.includes('web-ui-win-bash'), true)
  assert.equal(out.data.staleIds.includes('dsh-win-bash'), true)
  // 正常项仍然 matched
  const good = out.data.items.find((i) => i.id === 'ui-chat')
  assert.equal(good.status, 'matched')
  assert.equal(good.effective, true)
})

test('B1 fixture: 行/包彻底改名（web-ui-remote-web-ui / dsh-remote-web-ui）→ 旧 id 不命中，候选指向 remote-bridge', () => {
  const parsed = readPatch(fixture('patch-history-old.yml'))
  const out = lintPatch({ patchParsed: parsed, configs: liveConfigs, rows: liveRows, knownPackages })
  const stale = out.data.items.find((i) => i.id === 'web-ui-remote-web-ui')
  assert.equal(stale.status, 'missing-id')
  assert.equal(stale.candidates.some((c) => c.patchId === 'web-ui-remote-bridge'), true)
  assert.equal(stale.nameKnown, false)
  assert.equal(stale.nameCandidates.some((c) => c.name === '@linxin666/dsh-remote-bridge'), true)
})

test('B1: 重复 id 与「id 命中但 name 不一致」都要报', () => {
  const dup = readPatch('- id: ui-chat\n  name: "@deepseek-ai/dsh-client-ui-chat"\n  config: {}\n- id: ui-chat\n  name: "@deepseek-ai/dsh-client-ui-chat"\n  config: {}\n')
  const outDup = lintPatch({ patchParsed: dup, configs: liveConfigs, rows: liveRows, knownPackages })
  assert.equal(outDup.check.status, 'fail')
  assert.equal(outDup.data.items[1].status, 'duplicate-id')

  const wrongName = readPatch('- id: web-ui-win-bash\n  name: dsh-engineering-team\n  config: {}\n')
  const outName = lintPatch({ patchParsed: wrongName, configs: liveConfigs, rows: liveRows, knownPackages })
  assert.equal(outName.check.status, 'fail')
  assert.equal(outName.data.items[0].status, 'name-mismatch')
  assert.equal(outName.data.items[0].effective, false)
})

test('B1: 当前修复后的形态（id/name 对齐 live）→ pass', () => {
  const fixed = readPatch([
    '- id: ui-chat',
    '  name: "@deepseek-ai/dsh-client-ui-chat"',
    '  config: {}',
    '- id: web-ui-win-bash',
    '  name: "@linxin666/dsh-win-bash"',
    '  config:',
    '    replacePwsh: false',
    '- id: web-ui-remote-bridge',
    '  name: "@linxin666/dsh-remote-bridge"',
    '  config:',
    '    lanBind: true',
    '- id: preset-cordis',
    '  name: "@deepseek-ai/dsh-agent-preset"',
    '  config:',
    '    id: cordis',
    '    plugins:',
    '      - id: persona',
    '        name: "@deepseek-ai/dsh-persona"',
    '      - id: tool-document',
    '        name: "@deepseek-ai/dsh-tool-document"',
    '',
  ].join('\n'))
  const out = lintPatch({ patchParsed: fixed, configs: liveConfigs, rows: liveRows, knownPackages })
  assert.equal(out.check.status, 'pass')
  assert.equal(out.data.staleIds.length, 0)
  assert.equal(out.data.effectiveCount, 4)
  const refs = lintPresetRefs({ patchParsed: fixed, knownPackages })
  assert.equal(refs.check.status, 'pass')
})

test('B1.presetRefs: 预设内重复 id / 不存在的模块名 → fail', () => {
  const p = readPatch([
    '- id: preset-cordis',
    '  name: "@deepseek-ai/dsh-agent-preset"',
    '  config:',
    '    id: cordis',
    '    plugins:',
    '      - id: persona',
    '        name: "@deepseek-ai/dsh-persona"',
    '      - id: persona',
    '        name: "@deepseek-ai/dsh-no-such-module"',
    '',
  ].join('\n'))
  const refs = lintPresetRefs({ patchParsed: p, knownPackages })
  assert.equal(refs.check.status, 'fail')
  assert.equal(refs.problems.some((x) => x.kind === 'duplicate-id' && x.id === 'persona'), true)
  assert.equal(refs.problems.some((x) => x.kind === 'unknown-module' && x.name === '@deepseek-ai/dsh-no-such-module'), true)
})

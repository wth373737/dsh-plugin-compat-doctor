import { test } from 'node:test'
import assert from 'node:assert/strict'
import { checkReadiness, scanText, UPGRADE_ITEMS, checkStorage } from '../lib/checks/readiness.js'
import { probeRegistry } from '../lib/registry.js'

test('B7 readiness: 文本 fixture 命中 ctx.on( 与 timer 等 0.4 变更面（只提示）', () => {
  const text = [
    "import { Context } from '@deepseek-ai/cordis'",
    "export function apply(ctx) {",
    "  ctx.on('ready', () => {})",
    "  const t = ctx.timer.interval(() => {}, 1000)",
    "  const key = 'timer'",
    "  ctx.get('connection.authentication')",
    "}",
    'const label = "useTheme"',
  ].join('\n')
  const out = checkReadiness({ sources: [{ plugin: 'demo', file: 'index.js', text }], extraProfiles: [], guide: null })
  assert.equal(out.check.status, 'warn')
  const byId = Object.fromEntries(out.readiness.items.map((i) => [i.id, i]))
  assert.ok(byId['event-options-object'].hitCount >= 1)
  assert.ok(byId['timer-service-key'].hitCount >= 2)
  assert.ok(byId['service-key-colon'].hitCount >= 1)
  assert.ok(byId['slot-props'].hitCount >= 1)
  assert.equal(byId['react-19'].hitCount, 0)
  assert.equal(byId['event-options-object'].hits[0].plugin, 'demo')
  assert.equal(byId['event-options-object'].hits[0].file, 'index.js')
  assert.equal(byId['event-options-object'].hits[0].line, 3)
  assert.match(out.check.evidence.join('\n'), /不代表确定破坏/u)
})

test('B7 readiness: 干净源码 → pass；无源码 → skip；命中只来自 profile 配置也算', () => {
  const clean = checkReadiness({ sources: [{ plugin: 'x', file: 'index.js', text: 'export function apply(ctx) { ctx.tools.register({ name: "x" }) }' }] })
  assert.equal(clean.check.status, 'pass')
  const none = checkReadiness({ sources: [], extraProfiles: [] })
  assert.equal(none.check.status, 'skip')
  const profileHit = checkReadiness({
    sources: [{ plugin: 'x', file: 'index.js', text: 'export function apply(){}' }],
    extraProfiles: [{ label: 'cordis.patch.yml', text: '- id: preset-x\n  config:\n    plugins:\n      - id: tool-workflow\n        name: "@deepseek-ai/dsh-tool-workflow"\n' }],
  })
  assert.equal(profileHit.check.status, 'warn')
  const wf = profileHit.readiness.items.find((i) => i.id === 'workflow-ralph-removed')
  assert.ok(wf.hitCount >= 1)
  assert.equal(wf.hits[0].plugin, '(profile)')
})

test('B7: 全部 0.4 已知变更面条目都带 id/title/severity/re', () => {
  assert.ok(UPGRADE_ITEMS.length >= 15)
  for (const item of UPGRADE_ITEMS) {
    assert.equal(typeof item.id, 'string')
    assert.equal(typeof item.title, 'string')
    assert.equal(['high', 'medium', 'low'].includes(item.severity), true)
    assert.equal(item.re instanceof RegExp, true)
  }
})

test('B6 storage: 列出数据域并诚实标 unknown（不是 pass）', () => {
  const c = checkStorage({ domains: [{ name: 'workspace.json', kind: 'file', bytes: 100, note: 'version 标记 {"unit.version":2}' }] })
  assert.equal(c.status, 'unknown')
  assert.equal(c.data.domains.length, 1)
  assert.equal(checkStorage({ domains: [] }).status, 'skip')
})

test('A5 registry: 只读查询 metadata，判断 latest 是否接受当前运行时并找最高可接受版本', async () => {
  const registryDoc = {
    'dist-tags': { latest: '2.0.0' },
    versions: {
      '1.0.0': { name: 'pkg-a', version: '1.0.0', engines: { dsh: '>=0.3.0-rc.5 <0.4.0-0' } },
      '1.1.0': { name: 'pkg-a', version: '1.1.0', engines: { dsh: '>=0.3.0-rc.5 <0.4.0-0' } },
      '2.0.0': { name: 'pkg-a', version: '2.0.0', engines: { dsh: '>=0.4.0-rc.1 <0.5.0-0' } },
    },
  }
  const fakeFetch = async (url) => {
    assert.match(url, /registry\.npmjs\.org\/pkg-a/u)
    return new Response(JSON.stringify(registryDoc), { status: 200, headers: { 'content-type': 'application/json' } })
  }
  const installed = [
    { name: 'pkg-a', spec: '1.0.0', manifest: { name: 'pkg-a', version: '1.0.0' } },
    { name: '@local/linked', spec: 'link:I:/x', manifest: { name: '@local/linked', version: '0.1.0' } },
  ]
  const out = await probeRegistry({ installed, runtimeVersion: '0.3.0-rc.5', fetchImpl: fakeFetch })
  assert.equal(out.results.length, 1) // link 包不查询 registry
  const r = out.results[0]
  assert.equal(r.latest, '2.0.0')
  assert.equal(r.updateAvailable, true)
  assert.equal(r.latestAcceptsRuntime, false)
  assert.equal(r.acceptingCandidate, '1.1.0')
  assert.equal(r.status, 'ok')
})

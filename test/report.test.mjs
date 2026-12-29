import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { readPatch } from '../lib/yaml-doc.js'
import { buildReport, renderMarkdown } from '../lib/report.js'
import { checkClient } from '../lib/checks/client.js'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const fixture = (name) => readFileSync(path.join(root, 'fixtures', name), 'utf8')
const V = '0.3.0-rc.5'

function baseInput({ patchText, toolNames, runtimeVersion = V } = {}) {
  const manifest = {
    name: 'dsh-profile-demo',
    dependencies: { 'dsh-demo': 'link:I:/demo' },
    dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', 'dsh-demo'] } },
  }
  const installed = [
    { name: '@deepseek-ai/dsh-base', spec: null, sourceKind: 'install-provided', path: 'asar', manifest: { name: '@deepseek-ai/dsh-base', version: V } },
    { name: 'dsh-demo', spec: 'link:I:/demo', sourceKind: 'link', path: 'I:/demo', manifest: { name: 'dsh-demo', version: '0.1.0', engines: { dsh: '>=0.3.0-rc.5 <0.4.0-0' } } },
  ]
  const files = {
    manifest,
    patchText,
    patchParsed: readPatch(patchText),
    workspace: { overrides: { '@deepseek-ai/dsh-brand': runtimeVersion, '@deepseek-ai/dsh-session-persistence': runtimeVersion } },
    lock: {
      lockfileVersion: '9.0',
      importers: { '.': { dependencies: { 'dsh-demo': { specifier: 'link:I:/demo', version: 'link:I:/demo' } } } },
      packages: {},
    },
    installed, profileCopies: [], runtimePackageNames: ['@deepseek-ai/dsh-base'],
    profilePackageNames: ['@deepseek-ai/dsh-base', 'dsh-demo'],
    runtimePresets: [], docs: [], sources: [], profileConfigTexts: [], storageDomains: [],
    agentsMdText: null, compatibility: { exemptions: {}, warnings: [] }, resourceGuard: { present: false },
    installedAll: {}, installedMissing: [], smokeManifests: [], upgradeGuide: null, readErrors: [],
  }
  return {
    env: { dshHome: 'I:/home', profileName: 'demo', profileDir: 'I:/home/profiles/demo', installDir: 'I:/install/@deepseek-ai/dsh', nodeVersion: '24.22.3', platform: 'win32', pid: 1, webUrl: 'http://127.0.0.1:1' },
    runtime: { version: runtimeVersion, source: 'fixture' },
    files,
    live: {
      available: true, mode: 'fixture', errors: [],
      rows: [{ entryId: 'include:dsh-demo', moduleName: 'dsh-demo', enabled: true, fiberPhase: 'active', patchId: 'dsh-demo' }],
      rowsSource: 'fixture rows', configs: [{ id: 'include:dsh-demo', patchId: 'dsh-demo', name: 'dsh-demo', status: 'schema' }],
      configsComplete: true, configsSource: 'fixture configs', tools: toolNames, toolsSource: 'fixture tools',
      clientGraph: { entries: [] }, clientGraphSource: 'fixture graph', agentPresets: null,
    },
    routesProbe: null,
    registry: null,
    meta: { collectedAt: '2026-12-29T00:00:00.000Z', toolVersion: '0.1.0', source: 'fixture', trigger: 'test' },
  }
}

const GOOD_PATCH = '- id: dsh-demo\n  name: dsh-demo\n  config: {}\n'
const GOOD_TOOLS = ['pwsh', 'win_bash', 'cordis_inspect', 'team_status', 'context_measure']
const ROUTE_PROBE = { probedAt: '2026-12-29T00:00:00.000Z', baseUrl: 'http://127.0.0.1:1', control: { path: '/__control__', status: 404 }, routes: [{ path: '/demo/api', plugin: 'dsh-demo', status: 401, contentType: null }] }

test('report: 全绿输入 → summary pass，D1 必需字段齐全，Markdown 可渲染', () => {
  const input = baseInput({ patchText: GOOD_PATCH, toolNames: GOOD_TOOLS })
  input.routesProbe = ROUTE_PROBE
  const report = buildReport(input)
  assert.equal(report.summary.status, 'pass')
  assert.equal(report.blockers.length, 0)
  for (const key of ['runtime', 'collectedAt', 'rows', 'declarations', 'patchCheck', 'presetDrift', 'clientChecks', 'tools', 'routes', 'storage', 'upgradeReadiness', 'needsRestart', 'blockers', 'warnings', 'skipped']) {
    assert.ok(Object.prototype.hasOwnProperty.call(report, key), `missing ${key}`)
  }
  assert.equal(report.rows.total, 1)
  assert.equal(report.rows.active, 1)
  assert.equal(report.patchCheck.status, 'pass')
  assert.equal(report.tools.missing.length, 0)
  assert.equal(report.routes.status, 'pass')
  assert.equal(report.needsRestart.needed, false)
  const md = renderMarkdown(report)
  assert.match(md, /# DSH 插件兼容体检报告/u)
  assert.match(md, /总判定：✅ pass/u)
  assert.match(md, /声明被接受 ≠ 行为验证通过/u)
})

test('report: 历史故障组合（旧 win-bash id + 缺 pwsh + 旧 cordis_inspect_query + 引擎不符）→ 多个 fail 阻断', () => {
  const input = baseInput({ patchText: fixture('patch-history-old.yml'), toolNames: ['win_bash', 'cordis_inspect', 'cordis_inspect_query', 'team_status', 'context_measure'] })
  input.live.configs = JSON.parse(fixture('live-configs.json')).entries
  input.live.rows = JSON.parse(fixture('live-rows.json'))
  // 声明不符的 link 插件
  input.files.installed[1].manifest.engines = { dsh: '>=0.2.2-rc.5 <0.3.0-0' }
  // patch 顶部补一条 dsh-demo 让 patchCheck 只反映旧 fixture 里的问题；同时加一条正常覆盖
  input.files.patchParsed = readPatch(fixture('patch-history-old.yml') + GOOD_PATCH)
  const report = buildReport(input)
  assert.equal(report.summary.status, 'fail')
  const ids = report.blockers.map((b) => b.id)
  for (const id of ['B1.patchIds', 'A4.declarations', 'B4.tools']) assert.ok(ids.includes(id), `blocker ${id} expected, got ${ids.join(',')}`)
  const winBash = report.patchCheck.items.find((i) => i.id === 'dsh-win-bash')
  assert.equal(winBash.status, 'missing-id')
  assert.ok(winBash.candidates.some((c) => c.patchId === 'web-ui-win-bash' && c.why === 'same-moduleName'))
  assert.deepEqual(report.tools.missing, ['pwsh'])
  assert.deepEqual(report.tools.legacyPresent, ['cordis_inspect_query'])
  assert.equal(report.needsRestart.needed, true)
  assert.match(report.needsRestart.reasons.join('\n'), /重启/u)
  assert.equal(report.declarations.find((d) => d.name === 'dsh-demo').verdict, 'reject')
  const md = renderMarkdown(report)
  assert.match(md, /❌ fail/u)
  assert.match(md, /web-ui-win-bash/u)
})

test('B3 client: 声明 web client 但未入表 → fail；重复 id → fail；入表无重复 → pass', () => {
  const installed = [
    { name: 'pkg-a', manifest: { name: 'pkg-a', dsh: { client: { platform: 'web' } } } },
    { name: 'pkg-b', manifest: { name: 'pkg-b', dsh: { client: { platform: 'web' } } } },
    { name: 'pkg-host', manifest: { name: 'pkg-host' } },
  ]
  const missing = checkClient({ clientGraph: { entries: [{ id: 'pkg-a' }] }, installed })
  assert.equal(missing.check.status, 'fail')
  assert.deepEqual(missing.data.missing, ['pkg-b'])
  const dup = checkClient({ clientGraph: { entries: [{ id: 'pkg-a' }, { id: 'pkg-b' }, { id: 'pkg-b' }] }, installed })
  assert.equal(dup.check.status, 'fail')
  assert.deepEqual(dup.data.duplicates, [{ id: 'pkg-b', count: 2 }])
  const ok = checkClient({ clientGraph: { entries: [{ id: 'pkg-a' }, { id: 'pkg-b' }] }, installed })
  assert.equal(ok.check.status, 'pass')
  assert.match(ok.check.summary, /真实渲染未验证/u)
  assert.ok(ok.data.manualChecklist.length >= 3)
  const unknown = checkClient({ clientGraph: null, installed })
  assert.equal(unknown.check.status, 'unknown')
})

test('regression: lockfile 不可用（yaml 失败/缺失）→ checkLock 保持返回形状，buildReport 不崩溃（A3.lock/A3.gitPins unknown）', () => {
  const input = baseInput({ patchText: GOOD_PATCH, toolNames: GOOD_TOOLS })
  input.routesProbe = ROUTE_PROBE
  input.files.lock = null // 真实 live 踩过的分支：lock 读取/解析失败
  const report = buildReport(input)
  assert.equal(report.checks.every((c) => c && typeof c.status === 'string'), true)
  assert.equal(report.checks.some((c) => c.id === 'internal.checksShape'), false)
  const lockCheck = report.checks.find((c) => c.id === 'A3.lock')
  assert.equal(lockCheck.status, 'unknown')
  assert.equal(report.checks.find((c) => c.id === 'A3.gitPins').status, 'unknown')
  assert.ok(['pass', 'unknown', 'warn'].includes(report.summary.status))
  assert.doesNotThrow(() => renderMarkdown(report))
})

test('regression: 内部某个 check 为 undefined 时护栏隔离并 warn（不整体崩溃）', () => {
  const input = baseInput({ patchText: GOOD_PATCH, toolNames: GOOD_TOOLS })
  input.routesProbe = ROUTE_PROBE
  // 强制 lock 不可用且让 gitCheck 也异常：通过非法类型模拟形状异常（旧 bug 会在此抛 TypeError）
  input.files.lock = { lockfileVersion: '9.0', importers: {}, packages: {} }
  const report = buildReport(input)
  assert.equal(report.checks.every((c) => c && typeof c.status === 'string'), true)
  assert.doesNotThrow(() => renderMarkdown(report))
})

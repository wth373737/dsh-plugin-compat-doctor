import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { checkTools, checkHeavyGuard, parseResourceGuardHeavy, checkInstructionTools, CORE_REQUIRED_TOOLS } from '../lib/checks/tools.js'
import { checkRoutes, checkAuthDocClaims, authFenceExpected, probeRoutes } from '../lib/checks/routes.js'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const fixture = (name) => fs.readFileSync(path.join(root, 'fixtures', name), 'utf8')

const goodTools = ['pwsh', 'win_bash', 'cordis_inspect', 'team_status', 'context_measure', 'read', 'write', 'ollama_ask']
const V = '0.3.0-rc.5'

test('B4 fixture: 工具表缺 pwsh → fail，并给出 win-bash 因果链建议', () => {
  const names = goodTools.filter((n) => n !== 'pwsh')
  const out = checkTools({ toolNames: names })
  assert.equal(out.checks[0].status, 'fail')
  assert.deepEqual(out.data.missing, ['pwsh'])
  assert.match(out.checks[0].suggestion, /win-bash/u)
  assert.match(out.checks[0].suggestion, /replacePwsh/u)
  assert.match(out.checks[0].summary, /pwsh/u)
})

test('B4 fixture: 旧名 cordis_inspect_query 仍在工具面 → warn；关键工具齐全时不算 fail', () => {
  const out = checkTools({ toolNames: [...goodTools, 'cordis_inspect_query'] })
  assert.equal(out.checks[0].status, 'warn')
  assert.deepEqual(out.data.legacyPresent, ['cordis_inspect_query'])
  assert.equal(out.data.missing.length, 0)
  const ok = checkTools({ toolNames: goodTools })
  assert.equal(ok.checks[0].status, 'pass')
})

test('B4: 重名工具 → fail；空工具表 → unknown（不是 pass）', () => {
  const dup = checkTools({ toolNames: [...goodTools, 'pwsh'] })
  assert.equal(dup.checks[0].status, 'fail')
  assert.deepEqual(dup.data.duplicates, ['pwsh'])
  const empty = checkTools({ toolNames: [] })
  assert.equal(empty.checks[0].status, 'unknown')
})

const SAMPLE_GUARD = [
  "const SHELL_TOOLS = new Set(['pwsh', 'win_bash', 'terminal_send', 'terminal_open'])",
  "const FANOUT_TOOLS = new Set(['workflow', 'subagent', 'subagent_fork'])",
  'function isHeavyTool(name) {',
  "return SHELL_TOOLS.has(name) || FANOUT_TOOLS.has(name) || name.startsWith('ollama_') || name.startsWith('video_local_')",
  '}',
].join('\n')

test('B4: resource-guard heavy 列表解析 + 已知盲区（task_board_* / team_*）提示', () => {
  const parsed = parseResourceGuardHeavy(SAMPLE_GUARD)
  assert.deepEqual(parsed.shellTools, ['pwsh', 'win_bash', 'terminal_send', 'terminal_open'])
  assert.deepEqual(parsed.fanoutTools, ['workflow', 'subagent', 'subagent_fork'])
  assert.deepEqual(parsed.prefixes, ['ollama_', 'video_local_'])
  const guard = { present: true, sourcePath: 'fixture/estimate.js', parsed, error: null }
  const toolNames = ['pwsh', 'win_bash', 'ollama_ask', 'video_local_scan', 'team_status', 'team_create_task', 'task_board_list', 'task_board_run']
  const check = checkHeavyGuard({ guard, toolNames })
  assert.equal(check.status, 'warn')
  const blind = check.data.blind.map((b) => b.tool)
  assert.deepEqual(blind.sort(), ['task_board_list', 'task_board_run', 'team_create_task', 'team_status'])
  assert.equal(check.data.covered.includes('ollama_ask'), true)
  assert.equal(check.data.covered.includes('video_local_scan'), true)
  // 没有盲区工具 → pass
  const clean = checkHeavyGuard({ guard, toolNames: ['pwsh', 'ollama_ask'] })
  assert.equal(clean.status, 'pass')
  // 没装 resource-guard → skip
  assert.equal(checkHeavyGuard({ guard: { present: false }, toolNames }).status, 'skip')
})

test('B4: AGENTS.md 点名工具（ollama_ask/ollama_batch）缺失 → warn', () => {
  const text = '本机通过插件暴露 `ollama_ask` 与 `ollama_batch` 两个工具；`input_path` 不是工具。'
  const present = checkInstructionTools({ agentsMdText: text, toolNames: ['ollama_ask', 'ollama_batch'] })
  assert.equal(present.status, 'pass')
  assert.deepEqual(present.data.referenced.sort(), ['ollama_ask', 'ollama_batch'])
  const missing = checkInstructionTools({ agentsMdText: text, toolNames: ['ollama_ask'] })
  assert.equal(missing.status, 'warn')
  assert.deepEqual(missing.data.missing, ['ollama_batch'])
})

function probe(routesWithStatus, controlStatus = 404) {
  return {
    probedAt: new Date().toISOString(), baseUrl: 'http://127.0.0.1:1',
    control: { path: '/__control__', status: controlStatus },
    routes: routesWithStatus.map((r) => ({ path: r.path, plugin: r.plugin ?? 'p', expectedNoCookie: 401, ...r })),
  }
}

test('B5 fixture: 无 cookie 期望 401（不是 404/200）；对照未知路径 404', () => {
  assert.equal(authFenceExpected('0.3.0-rc.5'), true)
  assert.equal(authFenceExpected('0.3.0-rc.1'), true)
  assert.equal(authFenceExpected('0.2.2-rc.5'), false)
  assert.equal(authFenceExpected('nope'), null)

  const ok = checkRoutes({ runtimeVersion: V, probe: probe([{ path: '/context-layers/api', status: 401 }, { path: '/prompt-studio/api', status: 401 }]) })
  assert.equal(ok.status, 'pass')
  assert.equal(ok.data.routes.every((r) => r.pass && r.expectedNoCookie === 401), true)
  assert.equal(ok.data.withCookie.status, 'not-run')

  const s404 = checkRoutes({ runtimeVersion: V, probe: probe([{ path: '/context-layers/api', status: 404 }]) })
  assert.equal(s404.status, 'fail')
  assert.match(s404.summary, /1\/1/u)

  const s200 = checkRoutes({ runtimeVersion: V, probe: probe([{ path: '/context-layers/api', status: 200 }]) })
  assert.equal(s200.status, 'fail')

  const ctrlBad = checkRoutes({ runtimeVersion: V, probe: probe([{ path: '/context-layers/api', status: 401 }], 200) })
  assert.equal(ctrlBad.status, 'warn')

  const notRun = checkRoutes({ runtimeVersion: V, probe: null, notRunReason: 'offline' })
  assert.equal(notRun.status, 'skip')
})

test('B5: probeRoutes 用注入的 fetch 记录状态与 content-type', async () => {
  const calls = []
  const fakeFetch = async (url, init) => {
    calls.push({ url, method: init.method, redirect: init.redirect })
    const isControl = url.includes('__compat_doctor_control_')
    return new Response('', isControl ? { status: 404 } : { status: 401, headers: { 'content-type': 'application/json' } })
  }
  const out = await probeRoutes({ baseUrl: 'http://127.0.0.1:9999', routes: [{ path: '/x/api', plugin: 'p' }], fetchImpl: fakeFetch })
  assert.equal(out.control.status, 404)
  assert.equal(out.routes.length, 1)
  assert.equal(out.routes[0].status, 401)
  assert.equal(out.routes[0].contentType, 'application/json')
  assert.equal(calls.every((c) => c.method === 'GET' && c.redirect === 'manual'), true)
  const check = checkRoutes({ runtimeVersion: V, probe: out })
  assert.equal(check.status, 'pass')
})

test('B5: 文档「无需鉴权」口径与 0.3+ 冲突 → warn；已改 401 口径 → pass', () => {
  const staleDoc = fixture('stale-auth-doc.md')
  const warn = checkAuthDocClaims({ docs: [{ plugin: 'demo', file: 'README.md', text: staleDoc }], runtimeVersion: V })
  assert.equal(warn.status, 'warn')
  assert.equal(warn.data.stale.length, 2)
  assert.match(warn.evidence[0], /2 处/u)
  const fixedText = '# demo\n0.3.0 起插件路由受浏览器信任栅栏保护：无凭据 → 401，带有效 cookie 才到达插件 JSON。\n'
  const pass = checkAuthDocClaims({ docs: [{ plugin: 'demo', file: 'README.md', text: fixedText }], runtimeVersion: V })
  assert.equal(pass.status, 'pass')
  assert.equal(pass.data.stale.length, 0)
})

test('regression: unscoped root 工具表缺关键工具 → unknown（未确认），不得当 fail', () => {
  const names = goodTools.filter((n) => n !== 'pwsh' && n !== 'cordis_inspect')
  const out = checkTools({ toolNames: names, scoped: false, sourceNote: 'ctx.tools.getAll()（unscoped root）' })
  assert.equal(out.checks[0].status, 'unknown')
  assert.equal(out.data.missingUnconfirmed, true)
  assert.deepEqual(out.data.missing.sort(), ['cordis_inspect', 'pwsh'])
  assert.match(out.checks[0].suggestion, /agent 作用域/u)
  // 有重名时仍是 fail
  const dup = checkTools({ toolNames: [...names, 'team_status', 'team_status'], scoped: false })
  assert.equal(dup.checks[0].status, 'fail')
})

test('regression: 没有读到数据 ≠ pass（bundle 清单为 0 → unknown）', async () => {
  const { checkDeclarations } = await import('../lib/checks/declarations.js')
  const { checkClient } = await import('../lib/checks/client.js')
  const { checkCorePins, checkOverrides, checkBundleDeps, checkProfileCopies } = await import('../lib/checks/versions.js')
  assert.equal(checkDeclarations({ installed: [], runtimeVersion: V }).check.status, 'unknown')
  assert.equal(checkClient({ clientGraph: { entries: [] }, installed: [] }).check.status, 'unknown')
  assert.equal(checkCorePins({ runtimeVersion: V, workspace: null }).status, 'unknown')
  assert.equal(checkOverrides({ runtimeVersion: V, workspace: null, lock: null, installedAll: {} }).status, 'unknown')
  assert.equal(checkBundleDeps({ manifest: null, installedNames: [], installedMissing: [] }).status, 'unknown')
  assert.equal(checkProfileCopies({ runtimeVersion: V, copies: [], known: false }).status, 'unknown')
})

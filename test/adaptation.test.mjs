import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { applyCodemods, CODEMODS, MANUAL_RULES, planAdaptation, planRepo, loadTargetKB, SUPPORTED_TARGET, MAPPINGS_PATH } from '../lib/adaptation/engine.js'

const kb = loadTargetKB(SUPPORTED_TARGET)
const fixture = path.resolve('fixtures/adaptation/sample-plugin/lib/index.js')

test('M3 输入：KB rc.1 有 28 条升级指南（带出处）', () => {
  assert.equal(kb.version, '0.4.0-rc.1')
  assert.equal(kb.guideEntries.length, 28)
  for (const id of Object.values(CODEMODS).map((r) => r.guideId)) {
    const g = kb.guideEntries.find((x) => x.id === id)
    assert.ok(g, `guide missing: ${id}`)
    assert.equal(g.source.file, 'dsh-0.4.0-rc.1/package/docs/upgrade-guide/README.md')
    assert.ok(g.source.line > 0)
  }
})

test('M3 codemod cordis-event-options: 布尔 true→{prepend:true}、false 删除；动态表达式不改', () => {
  const src = [
    "ctx.on('session/event', listener, true)",
    "ctx.on('session/event', listener, false)",
    "ctx.once('ready', onReady, true)",
    "ctx.on('dynamic/event', listener, flag)",
  ].join('\n')
  const res = applyCodemods(src, { rules: ['cordis-event-options'] })
  assert.equal(res.changes.length, 3)
  assert.deepEqual(res.changes.map((c) => c.line), [1, 2, 3])
  assert.ok(res.changes.every((c) => c.guideId === 'cordis-event-options'))
  assert.ok(res.code.includes("ctx.on('session/event', listener, { prepend: true })"))
  assert.ok(res.code.includes("ctx.on('session/event', listener)\n"))
  assert.ok(res.code.includes("ctx.once('ready', onReady, { prepend: true })"))
  assert.ok(res.code.includes("ctx.on('dynamic/event', listener, flag)"))
  assert.ok(!res.code.includes("listener, false"))
})

test('M3 codemod cordis-associate-colon: 只改带引号服务键，不改属性访问/普通名字', () => {
  const src = [
    "const a = ctx.get('remote.workspace')",
    "const b = ctx.get('connection.authentication')",
    "ctx.provide('uiSession.sessionStatus', svc)",
    'const keep = ctx.remote.foo',
    "const other = 'remoteish.value'",
  ].join('\n')
  const res = applyCodemods(src, { rules: ['cordis-associate-colon'] })
  assert.equal(res.changes.length, 3)
  assert.ok(res.code.includes("ctx.get('remote:workspace')"))
  assert.ok(res.code.includes("ctx.get('connection:authentication')"))
  assert.ok(res.code.includes("ctx.provide('uiSession:sessionStatus', svc)"))
  assert.ok(res.code.includes('const keep = ctx.remote.foo'))
  assert.ok(res.code.includes("const other = 'remoteish.value'"))
  assert.equal(res.changes[0].guideId, 'cordis-associate-colon')
})

test('M3 codemod cordis-std-timer: inject/ctx.get/ctx.timer 迁移，helper 名与普通字符串不变', () => {
  const src = [
    "export const inject = ['timer', 'other']",
    "const t = ctx.get('timer')",
    'ctx.timer.setTimeout(() => {}, 10)',
    'const keep = ctx.timeout(() => {}, 5)',
    "const s = 'timer'",
  ].join('\n')
  const res = applyCodemods(src, { rules: ['cordis-std-timer'] })
  assert.ok(res.code.includes("export const inject = ['std:timer', 'other']"))
  assert.ok(res.code.includes("const t = ctx.get('std:timer')"))
  assert.ok(res.code.includes('ctx.std.timer.setTimeout('))
  assert.ok(res.code.includes('const keep = ctx.timeout('))
  assert.ok(res.code.includes("const s = 'timer'"))
  assert.ok(res.changes.length >= 3)
  assert.ok(res.changes.every((c) => c.guideId === 'cordis-std-timer'))
})

test('M3 全量 codemod 在临时副本上应用 → 产出 diff；原 fixture 不被修改', () => {
  const orig = fs.readFileSync(fixture, 'utf8')
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'compat-m3-'))
  const copy = path.join(dir, 'index.js')
  fs.writeFileSync(copy, orig, 'utf8')
  try {
    const res = applyCodemods(fs.readFileSync(copy, 'utf8'))
    // 确定性：至少 3+3+3 处
    assert.ok(res.changes.length >= 9, `changes=${res.changes.length}`)
    assert.equal(res.code.includes("ctx.on('session/event', listener, { prepend: true })"), true)
    assert.equal(res.code.includes("ctx.on('session/event', listener, false)"), false)
    assert.equal(res.code.includes("ctx.get('remote:workspace')"), true)
    assert.equal(res.code.includes("inject = ['std:timer', 'other']"), true)
    assert.equal(res.code.includes('ctx.std.timer.setTimeout'), true)
    // 人工规则命中仍存在（不自动改）
    assert.equal(res.code.includes('agentCarrier(agent)'), true)
    assert.equal(res.code.includes('parentAgentOptionsForDelegation(parent)'), true)
    assert.equal(res.code.includes("ctx.agentLoop.create('id')"), true)
    fs.writeFileSync(copy, res.code, 'utf8')
    fs.writeFileSync(path.join(dir, 'index.after.js'), res.code, 'utf8')
    // 原始 fixture 与真实仓库文件均未改
    assert.equal(fs.readFileSync(fixture, 'utf8'), orig)
    // 行号/引用
    assert.ok(res.changes.every((c) => c.line >= 1 && c.rule && c.guideId && c.before !== c.after))
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
})

test('M3 计划：fixture 仓库 → proposedChanges 引用 guide id/source/line/file；manual 与 uncertain 停下', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'compat-m3-repo-'))
  try {
    fs.mkdirSync(path.join(dir, 'lib'), { recursive: true })
    fs.writeFileSync(path.join(dir, 'lib', 'index.js'), fs.readFileSync(fixture, 'utf8'))
    const plan = planRepo({ kb, repo: { name: 'fixture-plugin', path: dir, ownedBy: 'wth373737', autoEligible: true } })
    assert.equal(plan.status, 'ok')
    assert.equal(plan.filesScanned, 1)
    assert.ok(plan.proposedChanges.length >= 9)
    for (const ch of plan.proposedChanges) {
      assert.equal(ch.auto, true)
      assert.ok(ch.guide && ch.guide.guideId, 'guide ref present')
      assert.equal(ch.guide.source.file, 'dsh-0.4.0-rc.1/package/docs/upgrade-guide/README.md')
      assert.ok(ch.guide.source.line > 0)
      assert.equal(ch.sourceEvidence.file, ch.guide.source.file)
      assert.equal(ch.sourceEvidence.line, ch.guide.source.line)
      assert.ok(typeof ch.file === 'string' && ch.file.endsWith('lib/index.js'))
      assert.ok(ch.line >= 1)
      assert.ok(ch.before && ch.after)
    }
    // manual 命中 agentCarrier / parentAgentOptionsForDelegation / agentLoop.create
    const manualRules = new Set(plan.manualReview.map((m) => m.rule))
    assert.ok(manualRules.has('agent-carrier'))
    assert.ok(manualRules.has('subagent-parent-options'))
    assert.ok(manualRules.has('agent-loop-create'))
    assert.ok(plan.manualReview.every((m) => m.auto === false && m.risk === 'high' && m.guide && m.sourceEvidence.line > 0))
    // 动态布尔第三参数 → uncertain（未自动改）
    assert.ok(plan.uncertain.some((u) => u.rule === 'cordis-event-options' && /Boolean\(agent\)/.test(u.snippet)))
    assert.equal(plan.autoEligible, true)
    assert.ok(plan.riskSummary.manual > 0 && plan.riskSummary.highest === 'high')
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
})

test('M3 计划：第三方或 autoEligible=false 不自动；缺仓库/ git 依赖标 missing 仅列出', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'compat-m3-repo2-'))
  try {
    fs.mkdirSync(path.join(dir, 'lib'), { recursive: true })
    fs.writeFileSync(path.join(dir, 'lib', 'index.js'), "ctx.on('x', fn, true)\n")
    const third = planRepo({ kb, repo: { name: 'third-party', path: dir, ownedBy: 'someone', autoEligible: true } })
    assert.equal(third.autoEligible, false) // ownedBy 非自己 → 永不自动
    assert.equal(third.proposedChanges.length, 1)
    const missing = planRepo({ kb, repo: { name: 'git-only', path: 'github:foo/bar', ownedBy: 'wth373737', autoEligible: false, reason: 'not checked out' } })
    assert.equal(missing.status, 'missing')
    assert.equal(missing.proposedChanges.length, 0)
    assert.ok(missing.notes.length > 0)
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
})

test('M3 planAdaptation 全量：读取真实 KB+mapping（只读，不改任何真实文件），策略字段完整', () => {
  const mappings = JSON.parse(fs.readFileSync(MAPPINGS_PATH, 'utf8'))
  assert.ok(mappings.repositories.length >= 10)
  const before = fs.statSync(fixture).mtimeMs
  const plan = planAdaptation({ kb, maxFiles: 40 })
  assert.equal(plan.mode, 'hypothetical-readonly-plan')
  assert.equal(plan.targetVersion, '0.4.0-rc.1')
  assert.equal(plan.kb.guideEntries, 28)
  assert.equal(plan.summary.repositories, mappings.repositories.length)
  assert.ok(plan.plans.length === mappings.repositories.length)
  assert.equal(plan.policy.readOnly, true)
  assert.equal(plan.policy.modifiesRealPluginFiles, false)
  assert.ok(plan.policy.executionPolicy.some((s) => /备份/u.test(s)))
  assert.ok(plan.policy.executionPolicy.some((s) => /回滚/u.test(s)))
  assert.ok(plan.policy.executionPolicy.some((s) => /commit\/push/u.test(s)))
  assert.ok(plan.policy.stopAndReport.some((s) => /uncertain/u.test(s)))
  // 只读：fixture 时间戳不变
  assert.equal(fs.statSync(fixture).mtimeMs, before)
  // 至少有一个真实映射被扫描或标记 missing（视本机仓库存在情况）；结构正确
  for (const p of plan.plans) {
    assert.equal(typeof p.plugin, 'string')
    assert.ok(['ok', 'missing', 'self'].includes(p.status))
    if (p.plugin === '@local/dsh-plugin-compat-doctor') assert.equal(p.status, 'self')
    assert.ok(Array.isArray(p.proposedChanges) && Array.isArray(p.manualReview) && Array.isArray(p.uncertain))
  }
})

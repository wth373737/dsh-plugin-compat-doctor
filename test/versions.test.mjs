import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  loadBuiltinKB, ensureQueueState, loadQueueState, saveQueueState, defaultQueueState,
  loadRegistrySnapshot, saveRegistrySnapshot, saveCatalog, loadCatalog, versionPaths,
} from '../lib/versions/store.js'
import {
  channelOf, buildCatalogEntries, decorateWithState, computePrompt, createPromptGate,
  transitionVersion, buildVersionView, findVersionDetail, compactVersionList,
} from '../lib/versions/service.js'
import { probeHostRegistry } from '../lib/versions/registry.js'

const kb = loadBuiltinKB()

test('M1 KB: 内置知识库含基线 + alpha.1..3 + rc.1；rc.1 有 28 条升级指南 + 11 份包文档', () => {
  assert.equal(kb.index.guideEntryCount, 28)
  assert.deepEqual(Object.keys(kb.docs).sort(), ['0.3.0-rc.5', '0.4.0-alpha.1', '0.4.0-alpha.2', '0.4.0-alpha.3', '0.4.0-rc.1'])
  const rc = kb.docs['0.4.0-rc.1']
  assert.equal(rc.guideEntries.length, 28)
  assert.equal(rc.packageDocs.length, 11)
  assert.equal(rc.sections.find((s) => s.key === 'changes').items.length, 32)
  const byScope = {}
  for (const g of rc.guideEntries) byScope[g.scopeVersion] = (byScope[g.scopeVersion] ?? 0) + 1
  assert.deepEqual(byScope, { 'v0.4.0-alpha.3': 1, 'v0.4.0-alpha.2': 15, 'v0.4.0-alpha.1': 12 })
  for (const g of rc.guideEntries) {
    assert.equal(typeof g.id, 'string')
    assert.equal(typeof g.summaryZh, 'string')
    assert.ok(g.summaryZh.length > 0)
    assert.equal(g.source.file, 'dsh-0.4.0-rc.1/package/docs/upgrade-guide/README.md')
    assert.ok(Number.isInteger(g.source.line) && g.source.line > 0)
    assert.ok(Array.isArray(g.affects.areas) && g.affects.areas.length > 0)
    assert.ok(['breaking', 'behavior'].includes(g.affects.severity))
    assert.equal(typeof g.affects.templateHint, 'string')
    assert.ok(g.links.zh.endsWith('guide.zh.md'))
    assert.ok(g.guideZh.length > 50)
  }
  // 关键条目存在且带合理 affects / templateHint
  const timer = rc.guideEntries.find((g) => g.id === 'cordis-std-timer')
  assert.ok(timer)
  assert.ok(timer.affects.areas.includes('cordis'))
  assert.equal(timer.affects.templateHint, 'codemod:timer-to-std-timer')
  // workflow/Ralph 移除、工具注册表等属于 release notes「其他变更」；28 条升级指南没覆盖它们，但重要变更必须保留（M3 影响面映射会用）
  assert.ok(rc.importantChanges.some((c) => /workflow.*Ralph|workflow 和 Ralph/iu.test(c.text)))
  assert.ok(rc.importantChanges.some((c) => /工具注册表|tool-presentation/iu.test(c.text)))
  assert.ok(rc.importantChanges.some((c) => /服务键名分隔符|ctx\.on\(\)/iu.test(c.text)))
  const byId = Object.fromEntries(rc.guideEntries.map((g) => [g.id, g]))
  assert.equal(byId['agent-carrier'].affects.severity, 'breaking')
  assert.equal(byId['cordis-associate-colon'].affects.templateHint, 'codemod:service-key-colon')
  assert.equal(byId['cordis-event-options'].affects.templateHint, 'codemod:event-options-object')
  // alpha.1..3 各自只挂 outgoing 子集（不重复存全部）
  assert.equal(kb.docs['0.4.0-alpha.1'].outgoingGuideEntries.length, 12)
  assert.equal(kb.docs['0.4.0-alpha.2'].outgoingGuideEntries.length, 15)
  assert.equal(kb.docs['0.4.0-alpha.3'].outgoingGuideEntries.length, 1)
  assert.equal(kb.docs['0.4.0-alpha.1'].guideEntries.length, 0)
  // 包文档抽取带出处/标题/摘要/目录
  const pm = rc.packageDocs.find((p) => p.package === '@deepseek-ai/dsh-plugin-manager')
  assert.ok(pm)
  assert.ok(pm.headings.length > 3)
  assert.ok(pm.readme.startsWith('pkgs/dsh-plugin-manager/package/'))
  assert.ok(pm.summary.length > 0)
  // baseline
  assert.equal(kb.docs['0.3.0-rc.5'].baseline, true)
  assert.equal(kb.docs['0.3.0-rc.5'].summary.includes('0.3.0-rc.5'), true)
})

test('M1 channelOf: 不按通道过滤，只标注', () => {
  assert.equal(channelOf('0.4.0-alpha.1'), 'alpha')
  assert.equal(channelOf('0.4.0-rc.1'), 'rc')
  assert.equal(channelOf('0.4.0'), 'stable')
  assert.equal(channelOf('0.4.0-beta.2'), 'beta')
  assert.equal(channelOf('bad'), 'unknown')
})

test('M1 catalog: KB 与 registry 快照合并（publishedAt 注入、registry-only 标 kbAvailable=false、排序）', () => {
  const registry = {
    fetchedAt: '2026-12-29T06:00:00.000Z', source: 'fake', latest: '0.4.0', next: '0.4.0-rc.2',
    distTags: { latest: '0.4.0', next: '0.4.0-rc.2' },
    versions: [
      { version: '0.4.0-rc.1', publishedAt: '2026-12-28T00:00:00.000Z', deprecated: null },
      { version: '0.4.0-rc.2', publishedAt: '2026-12-29T05:00:00.000Z', deprecated: null },
      { version: '0.4.0', publishedAt: '2026-12-29T06:00:00.000Z', deprecated: null },
      { version: '0.3.0-rc.5', publishedAt: '2026-12-20T00:00:00.000Z', deprecated: null },
    ],
    times: {},
  }
  const entries = buildCatalogEntries({ kb, registrySnapshot: registry })
  assert.deepEqual(entries.map((e) => e.version), ['0.3.0-rc.5', '0.4.0-alpha.1', '0.4.0-alpha.2', '0.4.0-alpha.3', '0.4.0-rc.1', '0.4.0-rc.2', '0.4.0'])
  const rc1 = entries.find((e) => e.version === '0.4.0-rc.1')
  assert.equal(rc1.source, 'builtin-kb')
  assert.equal(rc1.publishedAt, '2026-12-28T00:00:00.000Z')
  assert.equal(rc1.guideEntryCount, 28)
  const rc2 = entries.find((e) => e.version === '0.4.0-rc.2')
  assert.equal(rc2.kbAvailable, false)
  assert.equal(rc2.source, 'registry-metadata')
  assert.equal(rc2.publishedAt, '2026-12-29T05:00:00.000Z')
  assert.equal(channelOf('0.4.0'), 'stable')
})

test('M1 view/prompt: 默认 lastAdapted=0.3.0-rc.5 → 4 个候选全 unseen → 应弹窗；通道/发布时间/摘要都在', () => {
  const state = defaultQueueState()
  const view = buildVersionView({ kb, state, runtimeVersion: '0.3.0-rc.5', now: '2026-12-29T07:00:00.000Z' })
  assert.equal(view.baseline, '0.3.0-rc.5')
  assert.equal(view.lastAdapted, '0.3.0-rc.5')
  assert.equal(view.runtimeVersion, '0.3.0-rc.5')
  assert.equal(view.summary.candidateCount, 4)
  assert.equal(view.summary.unseen, 4)
  assert.equal(view.summary.adapted, 0)
  assert.equal(view.prompt.shouldShow, true)
  assert.equal(view.prompt.newCount, 4)
  assert.deepEqual(view.prompt.items.map((i) => i.version), ['0.4.0-alpha.1', '0.4.0-alpha.2', '0.4.0-alpha.3', '0.4.0-rc.1'])
  assert.ok(view.prompt.items.every((i) => i.isNew === true && i.status === 'unknown'))
  assert.deepEqual(view.prompt.items.map((i) => i.channel), ['alpha', 'alpha', 'alpha', 'rc'])
  const rc = view.prompt.items.find((i) => i.version === '0.4.0-rc.1')
  assert.ok(rc.highlights.length > 0)
  assert.match(rc.highlights.join(' '), /workflow|Ralph|上下文压缩|服务键/u)
  // baseline 不算候选
  assert.equal(view.versions.find((v) => v.version === '0.3.0-rc.5').status, 'baseline')
})

test('M1 状态机: skipped/pending 是待处理队列；全部 seen/skipped 后不再自动弹；可重新拉回', () => {
  let state = defaultQueueState()
  state = transitionVersion(state, '0.4.0-alpha.1', 'skipped')
  state = transitionVersion(state, '0.4.0-alpha.2', 'seen')
  state = transitionVersion(state, '0.4.0-alpha.3', 'skipped')
  // rc.1 仍是 unseen → 仍应弹
  let view = buildVersionView({ kb, state, runtimeVersion: '0.3.0-rc.5' })
  assert.equal(view.prompt.shouldShow, true)
  assert.equal(view.prompt.newCount, 1)
  assert.equal(view.summary.skipped, 2)
  // 把 skipped 拉回 pending（同一待处理队列），状态合法
  state = transitionVersion(state, '0.4.0-alpha.1', 'pending')
  assert.equal(state.versions['0.4.0-alpha.1'].status, 'pending')
  // 把 rc.1 也标 seen → 无 unseen → 不自动弹
  state = transitionVersion(state, '0.4.0-rc.1', 'seen')
  view = buildVersionView({ kb, state, runtimeVersion: '0.3.0-rc.5' })
  assert.equal(view.prompt.shouldShow, false)
  assert.equal(view.prompt.newCount, 0)
  assert.equal(view.summary.unseen, 0)
  // prompt.items 仍列出未 adapted 的候选（供队列面板/批量选择），但 shouldShow=false 不会自动弹
  assert.equal(view.prompt.items.length, 4)
  assert.equal(view.prompt.skippedCount, 2) // alpha.1(pending) + alpha.3(skipped)；alpha.2/rc.1 是 seen
})

test('M1 状态机: 非法迁移被拒；skipped→adapting→adapted 合法并推进 lastAdapted', () => {
  let state = defaultQueueState()
  state = transitionVersion(state, '0.4.0-rc.1', 'skipped')
  assert.throws(() => transitionVersion(state, '0.4.0-rc.1', 'bogus'), /invalid queue status/u)
  assert.throws(() => transitionVersion(state, '0.4.0-rc.1', 'adapted'), /invalid transition/u) // skipped 不能直接 adapted
  state = transitionVersion(state, '0.4.0-rc.1', 'adapting')
  assert.equal(state.versions['0.4.0-rc.1'].status, 'adapting')
  // A) 适配完成但不推进 lastAdapted：adapted 终态、不再列入 prompt、其余 alpha 仍 unseen
  const adapted = transitionVersion(state, '0.4.0-rc.1', 'adapted', { commit: 'deadbeef' })
  assert.equal(adapted.versions['0.4.0-rc.1'].status, 'adapted')
  assert.equal(adapted.versions['0.4.0-rc.1'].commit, 'deadbeef')
  assert.equal(adapted.lastAdapted, '0.3.0-rc.5')
  assert.throws(() => transitionVersion(adapted, '0.4.0-rc.1', 'skipped'), /invalid transition/u) // adapted 终态
  const viewA = buildVersionView({ kb, state: adapted })
  assert.equal(viewA.summary.adapted, 1)
  assert.equal(viewA.summary.candidateCount, 3) // alpha.1..3 仍 > 0.3.0-rc.5 且未 adapted
  assert.equal(viewA.prompt.shouldShow, true)
  assert.equal(viewA.prompt.items.some((i) => i.version === '0.4.0-rc.1'), false)
  // B) 适配完成并推进 lastAdapted=0.4.0-rc.1：比它低的 alpha 不再是候选，prompt 不再弹
  const advanced = transitionVersion(state, '0.4.0-rc.1', 'adapted', { lastAdapted: '0.4.0-rc.1' })
  assert.equal(advanced.lastAdapted, '0.4.0-rc.1')
  const viewB = buildVersionView({ kb, state: advanced })
  assert.equal(viewB.summary.candidateCount, 0)
  assert.equal(viewB.prompt.shouldShow, false)
})

test('M1 新版本到来: 已有 skipped/seen 的旧版本与新的 unseen 一起列出供批量选择', () => {
  let state = defaultQueueState()
  state = transitionVersion(state, '0.4.0-alpha.1', 'skipped')
  state = transitionVersion(state, '0.4.0-alpha.2', 'seen')
  state = transitionVersion(state, '0.4.0-alpha.3', 'skipped')
  state = transitionVersion(state, '0.4.0-rc.1', 'seen')
  const registry = { fetchedAt: 'x', source: 'fake', latest: '0.4.0-rc.2', next: '0.4.0-rc.2', distTags: { latest: '0.4.0-rc.2' }, versions: [{ version: '0.4.0-rc.2', publishedAt: '2026-12-29T08:00:00.000Z', deprecated: null }], times: {} }
  const view = buildVersionView({ kb, registrySnapshot: registry, state })
  assert.equal(view.prompt.shouldShow, true) // 新版本 unseen 触发
  assert.equal(view.prompt.newCount, 1)
  assert.equal(view.prompt.skippedCount, 2)
  assert.deepEqual(view.prompt.items.map((i) => i.version), ['0.4.0-alpha.1', '0.4.0-alpha.2', '0.4.0-alpha.3', '0.4.0-rc.1', '0.4.0-rc.2'])
  assert.equal(view.prompt.items.find((i) => i.version === '0.4.0-rc.2').isNew, true)
  assert.equal(view.prompt.items.find((i) => i.version === '0.4.0-alpha.1').status, 'skipped')
})

test('M1 PromptGate: 同一进程只弹一次；无 unseen 不弹；reset 后重新评估', () => {
  const gate = createPromptGate()
  const withUnseen = buildVersionView({ kb, state: defaultQueueState() })
  const r1 = gate.evaluate(withUnseen)
  assert.equal(r1.show, true)
  assert.equal(gate.fired, true)
  const r2 = gate.evaluate(withUnseen)
  assert.equal(r2.show, false)
  assert.equal(r2.reason, 'already-shown-this-process')
  const gate2 = createPromptGate()
  let state = defaultQueueState()
  for (const v of ['0.4.0-alpha.1', '0.4.0-alpha.2', '0.4.0-alpha.3', '0.4.0-rc.1']) state = transitionVersion(state, v, 'seen')
  const r3 = gate2.evaluate(buildVersionView({ kb, state }))
  assert.equal(r3.show, false)
  assert.equal(r3.reason, 'no-unseen-candidates')
  assert.equal(gate2.fired, false) // 没弹不算已弹
  gate.reset()
  assert.equal(gate.evaluate(withUnseen).show, true)
})

test('M1 持久化: 原子写 queue/catalog/registry-snapshot；无残留 tmp；默认 lastAdapted=0.3.0-rc.5', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'compat-doctor-m1-'))
  const dataDir = path.join(dir, 'data')
  const state = ensureQueueState(dataDir)
  assert.equal(state.lastAdapted, '0.3.0-rc.5')
  assert.equal(state.baseline, '0.3.0-rc.5')
  for (const f of ['queue.json']) assert.equal(fs.existsSync(path.join(versionPaths(dataDir).dir, f)), true)
  let s2 = transitionVersion(loadQueueState(dataDir), '0.4.0-rc.1', 'skipped')
  s2 = transitionVersion(s2, '0.4.0-rc.1', 'pending')
  saveQueueState(dataDir, s2)
  const reloaded = loadQueueState(dataDir)
  assert.equal(reloaded.versions['0.4.0-rc.1'].status, 'pending')
  assert.equal(reloaded.versions['0.4.0-rc.1'].firstSeenAt.length > 10, true)
  // 再次 ensure 不覆盖已有状态
  assert.equal(ensureQueueState(dataDir).versions['0.4.0-rc.1'].status, 'pending')
  const snap = { fetchedAt: 't', source: 'fake', latest: '0.4.0-rc.1', next: null, distTags: {}, versions: [], times: {} }
  saveRegistrySnapshot(dataDir, snap)
  assert.deepEqual(loadRegistrySnapshot(dataDir), snap)
  saveCatalog(dataDir, { schemaVersion: 1, hello: 'world' })
  assert.equal(loadCatalog(dataDir).hello, 'world')
  const leftovers = fs.readdirSync(versionPaths(dataDir).dir).filter((f) => f.includes('.tmp-'))
  assert.deepEqual(leftovers, [])
  // 损坏的 queue 文件 → 归一化回默认值（不崩溃）
  fs.writeFileSync(versionPaths(dataDir).queue, '{not json', 'utf8')
  assert.equal(loadQueueState(dataDir).lastAdapted, '0.3.0-rc.5')
  fs.rmSync(dir, { recursive: true, force: true })
})

test('M1 registry: 只读 metadata 解析 dist-tags/time/versions；HTTP 错误抛出', async () => {
  const doc = {
    'dist-tags': { latest: '0.4.0', next: '0.4.0-rc.2', alpha: '0.4.0-alpha.3' },
    time: { created: 'x', modified: 'y', '0.4.0-alpha.1': '2026-11-01T00:00:00.000Z', '0.4.0-rc.2': '2026-12-29T05:00:00.000Z', '0.4.0': '2026-12-29T06:00:00.000Z' },
    versions: { '0.4.0-alpha.1': { name: '@deepseek-ai/dsh' }, '0.4.0-rc.2': { name: '@deepseek-ai/dsh' }, '0.4.0': { name: '@deepseek-ai/dsh' } },
  }
  const fakeFetch = async (url, init) => {
    assert.match(url, /registry\.npmjs\.org\/@deepseek-ai%2fdsh/u)
    assert.equal(init.method, 'GET')
    return new Response(JSON.stringify(doc), { status: 200, headers: { 'content-type': 'application/json' } })
  }
  const snap = await probeHostRegistry({ fetchImpl: fakeFetch })
  assert.equal(snap.name, '@deepseek-ai/dsh')
  assert.equal(snap.latest, '0.4.0')
  assert.equal(snap.next, '0.4.0-rc.2')
  assert.equal(snap.distTags.alpha, '0.4.0-alpha.3')
  assert.deepEqual(snap.versions.map((v) => v.version), ['0.4.0', '0.4.0-alpha.1', '0.4.0-rc.2'])
  assert.equal(snap.versions.find((v) => v.version === '0.4.0-rc.2').publishedAt, '2026-12-29T05:00:00.000Z')
  assert.equal(snap.times._created, 'x')
  await assert.rejects(() => probeHostRegistry({ fetchImpl: async () => new Response('no', { status: 500 }) }), /HTTP 500/u)
})

test('M1 输出紧凑: 低于基线的历史版本保留在 catalog 但不淹没工具输出；baseline/候选/adapted 保留', () => {
  const registry = {
    fetchedAt: 'x', source: 'fake', latest: '0.4.0-rc.1', next: '0.4.0-rc.1', distTags: { latest: '0.4.0-rc.1' },
    versions: [
      { version: '0.1.7-rc.2', publishedAt: null, deprecated: null }, { version: '0.2.2-rc.5', publishedAt: null, deprecated: null },
      { version: '0.3.0-rc.1', publishedAt: null, deprecated: null }, { version: '0.3.0-rc.5', publishedAt: null, deprecated: null },
      { version: '0.4.0-alpha.1', publishedAt: null, deprecated: null }, { version: '0.4.0-rc.1', publishedAt: null, deprecated: null },
    ], times: {},
  }
  const view = buildVersionView({ kb, registrySnapshot: registry, state: defaultQueueState() })
  assert.equal(view.versions.length, 8) // catalog 全量：5 个 KB 版本 + 3 个 registry-only 旧版本（0.1.7-rc.2 / 0.2.2-rc.5 / 0.3.0-rc.1）
  assert.equal(view.summary.catalogTotal, 8)
  const compact = compactVersionList(view.versions, view.lastAdapted)
  // 紧凑列表 = baseline + 候选（alpha.1/2/3 + rc.1）；低于基线的 3 个 registry 旧版本被隐藏
  assert.deepEqual(compact.map((v) => v.version), ['0.3.0-rc.5', '0.4.0-alpha.1', '0.4.0-alpha.2', '0.4.0-alpha.3', '0.4.0-rc.1'])
  for (const old of ['0.1.7-rc.2', '0.2.2-rc.5', '0.3.0-rc.1']) assert.equal(compact.some((v) => v.version === old), false)
})

test('M1 detail: 单版本详情含分节/重要变更/升级指南摘要/包文档；不内嵌 guideZh 全文', () => {
  const detail = findVersionDetail({ kb, state: defaultQueueState(), version: '0.4.0-rc.1' })
  assert.ok(detail)
  assert.equal(detail.version, '0.4.0-rc.1')
  assert.equal(detail.guideEntries.length, 28)
  assert.equal(detail.packageDocs.length, 11)
  assert.ok(detail.sections.some((s) => s.key === 'changes' && s.items.length === 32))
  assert.ok(detail.importantChanges.some((c) => /workflow|Ralph/u.test(c.text)))
  const g = detail.guideEntries[0]
  assert.equal(Object.prototype.hasOwnProperty.call(g, 'guideZh'), false)
  assert.ok(g.guideZhExcerpt.length > 20)
  assert.ok(g.affects.areas.length > 0)
  // alpha.1 详情：outgoing 子集在 outgoingGuideEntries
  const a1 = findVersionDetail({ kb, state: defaultQueueState(), version: '0.4.0-alpha.1' })
  assert.equal(a1.guideEntries.length, 0)
  assert.equal(a1.outgoingGuideEntries.length, 12)
  assert.equal(findVersionDetail({ kb, state: defaultQueueState(), version: '9.9.9' }), null)
})

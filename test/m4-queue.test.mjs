import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import { applyQueueAction, QUEUE_OPS } from '../lib/versions/actions.js'
import { checkWriteRequest, readJsonBody, MAX_BODY_BYTES, WRITE_HEADER, WRITE_HEADER_VALUE } from '../lib/versions/http.js'
import { loadBuiltinKB, ensureQueueState, saveQueueState, loadQueueState, versionPaths } from '../lib/versions/store.js'

const kb = loadBuiltinKB()
const ALL = ['0.4.0-alpha.1', '0.4.0-alpha.2', '0.4.0-alpha.3', '0.4.0-rc.1']

function tempDir() { return fs.mkdtempSync(path.join(os.tmpdir(), 'compat-m4-')) }
function act(dir, op, versions, extra = {}) { return applyQueueAction({ dataDir: dir, kb, runtimeVersion: '0.3.0-rc.5', op, versions, ...extra }) }

test('M4 action: skip 逐版本/批量；skipped 保留在队列，全部跳过后 prompt.shouldShow=false；queue.json/catalog.json 落盘', () => {
  const dir = tempDir()
  try {
    const state0 = ensureQueueState(dir)
    assert.equal(state0.lastAdapted, '0.3.0-rc.5')
    let res = act(dir, 'skip', ['0.4.0-alpha.1', '0.4.0-alpha.2'])
    assert.equal(res.ok, true)
    assert.equal(res.changed.length, 2)
    assert.deepEqual(res.changed.map((c) => c.to), ['skipped', 'skipped'])
    assert.equal(res.view.prompt.shouldShow, true)
    assert.equal(res.view.prompt.newCount, 2) // alpha.3 + rc.1 仍 unseen
    assert.equal(res.view.prompt.skippedCount, 2)
    let q = loadQueueState(dir)
    assert.equal(q.versions['0.4.0-alpha.1'].status, 'skipped')
    assert.ok(q.updatedAt)
    const cat = JSON.parse(fs.readFileSync(versionPaths(dir).catalog, 'utf8'))
    assert.equal(cat.summary.skipped, 2)
    assert.equal(cat.prompt.shouldShow, true)
    // 幂等：再 skip 已 skipped → unchanged，不报错
    res = act(dir, 'skip', ['0.4.0-alpha.1'])
    assert.equal(res.ok, true); assert.equal(res.changed.length, 0); assert.deepEqual(res.unchanged, ['0.4.0-alpha.1'])
    // 跳过其余 → 全部 seen/skipped，不再自动弹
    res = act(dir, 'skip', ['0.4.0-alpha.3', '0.4.0-rc.1'])
    assert.equal(res.ok, true)
    assert.equal(res.view.prompt.shouldShow, false)
    assert.equal(res.view.prompt.newCount, 0)
    assert.equal(res.view.prompt.items.length, 4) // 仍列出候选供队列面板/批量处理
    q = loadQueueState(dir)
    for (const v of ALL) assert.equal(q.versions[v].status, 'skipped')
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
})

test('M4 action: unskip 从 skipped/pending 恢复为 seen（不自动弹）；request-adapt → pending+requestedAt 且不表示已适配', () => {
  const dir = tempDir()
  try {
    assert.equal(act(dir, 'skip', ALL).ok, true)
    // skipped → seen
    let res = act(dir, 'unskip', ['0.4.0-rc.1'])
    assert.equal(res.ok, true); assert.equal(res.changed[0].from, 'skipped'); assert.equal(res.changed[0].to, 'seen')
    assert.equal(res.view.prompt.shouldShow, false) // 全部已 seen/skipped，不自动弹
    assert.equal(res.view.prompt.items.find((i) => i.version === '0.4.0-rc.1').status, 'seen')
    // request-adapt: seen → pending + requestedAt；不变成 adapted，不开始真改代码
    res = act(dir, 'request-adapt', ['0.4.0-rc.1'], { note: 'UI 选择开始适配' })
    assert.equal(res.ok, true); assert.equal(res.changed[0].from, 'seen'); assert.equal(res.changed[0].to, 'pending')
    let q = loadQueueState(dir)
    assert.equal(q.versions['0.4.0-rc.1'].status, 'pending')
    assert.ok(q.versions['0.4.0-rc.1'].requestedAt)
    assert.equal(q.versions['0.4.0-rc.1'].requestedBy, 'ui-or-tool')
    assert.equal(q.versions['0.4.0-rc.1'].note, 'UI 选择开始适配')
    assert.equal(q.lastAdapted, '0.3.0-rc.5') // 未适配不推进
    assert.equal(res.view.summary.adapted, 0)
    // 请求 pending 幂等
    res = act(dir, 'request-adapt', ['0.4.0-alpha.1']) // skipped→pending 也允许
    assert.equal(res.ok, true); assert.equal(res.changed[0].from, 'skipped'); assert.equal(res.changed[0].to, 'pending')
    res = act(dir, 'request-adapt', ['0.4.0-alpha.1'])
    assert.equal(res.ok, true); assert.equal(res.changed.length, 0); assert.deepEqual(res.unchanged, ['0.4.0-alpha.1'])
    // pending → unskip(=seen) 允许
    res = act(dir, 'unskip', ['0.4.0-alpha.1'])
    assert.equal(res.ok, true); assert.equal(res.changed[0].to, 'seen')
    q = loadQueueState(dir)
    assert.equal(q.versions['0.4.0-alpha.1'].status, 'seen')
    // skipped/pending 状态可再 skip：pending → skipped
    res = act(dir, 'skip', ['0.4.0-alpha.2'])
    assert.equal(res.ok, true)
    res = act(dir, 'skip', ['0.4.0-alpha.2'])
    assert.equal(res.ok, true); assert.equal(res.changed.length, 0)
    // 非法：seen→skip ok? 允许；seen→request-adapt 允许；测试 adapted 拒绝
    const st = loadQueueState(dir)
    st.versions['0.4.0-alpha.3'] = { ...(st.versions['0.4.0-alpha.3'] || {}), version: '0.4.0-alpha.3', status: 'adapted', adaptedAt: new Date().toISOString(), commit: 'abc123' }
    saveQueueState(dir, st)
    for (const op of ['skip', 'unskip', 'request-adapt']) {
      const bad = act(dir, op, ['0.4.0-alpha.3'])
      assert.equal(bad.ok, false, `${op} on adapted must fail`)
      assert.match(bad.error, /adapted|不能/u)
    }
    // adapted 状态保持不变
    assert.equal(loadQueueState(dir).versions['0.4.0-alpha.3'].status, 'adapted')
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
})

test('M4 action: 整批校验原子性（含非法版本则全部不写）；非候选/非法 op/空数组拒绝', () => {
  const dir = tempDir()
  try {
    ensureQueueState(dir) // 初始化默认 queue.json（真实 Host 激活/首次 compat_versions 也会做）
    const before = fs.readFileSync(versionPaths(dir).queue, 'utf8')
    let res = act(dir, 'skip', ['0.4.0-rc.1', '0.3.0-rc.5']) // rc.5 不高于 lastAdapted
    assert.equal(res.ok, false); assert.match(res.error, /不高于 lastAdapted/u)
    assert.equal(fs.readFileSync(versionPaths(dir).queue, 'utf8'), before) // 未写
    assert.equal(loadQueueState(dir).versions['0.4.0-rc.1'], undefined)
    res = act(dir, 'skip', ['0.4.0-rc.1', 'not-a-version'])
    assert.equal(res.ok, false); assert.match(res.error, /invalid version/u)
    assert.equal(loadQueueState(dir).versions['0.4.0-rc.1'], undefined)
    assert.equal(act(dir, 'bogus', ['0.4.0-rc.1']).ok, false)
    assert.equal(act(dir, 'skip', []).ok, false)
    assert.equal(act(dir, 'unskip', ['0.4.0-rc.1']).ok, false) // unknown 不能 unskip
    assert.deepEqual(QUEUE_OPS, ['skip', 'unskip', 'request-adapt'])
    // 合法请求后队列与 catalog 同步
    res = act(dir, 'skip', ['0.4.0-rc.1'])
    assert.equal(res.ok, true)
    const cat = JSON.parse(fs.readFileSync(versionPaths(dir).catalog, 'utf8'))
    assert.equal(cat.prompt.items.find((i) => i.version === '0.4.0-rc.1').status, 'skipped')
    assert.equal(cat.versions.find((v) => v.version === '0.4.0-rc.1').status, 'skipped')
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
})

function fakeReq(over = {}) {
  return { method: 'POST', headers: { 'content-type': 'application/json', origin: 'http://127.0.0.1:54990', 'sec-fetch-site': 'same-origin', [WRITE_HEADER]: WRITE_HEADER_VALUE, ...over } }
}

test('M4 HTTP 安全护栏: 同源 JSON POST + 自定义头 + Origin/Sec-Fetch-Site；缺一即拒', () => {
  const expected = 'http://127.0.0.1:54990'
  assert.equal(checkWriteRequest(fakeReq(), expected).ok, true)
  assert.equal(checkWriteRequest(fakeReq({ 'sec-fetch-site': undefined }), expected).ok, true) // 无 SFS 时仍要求 Origin 匹配
  assert.equal(checkWriteRequest(fakeReq({ origin: undefined }), expected).ok, false)
  assert.equal(checkWriteRequest(fakeReq({ origin: undefined, 'sec-fetch-site': 'same-origin' }), expected).ok, false) // 必须有 Origin
  assert.equal(checkWriteRequest(fakeReq({ origin: 'http://evil.example' }), expected).status, 403)
  assert.equal(checkWriteRequest(fakeReq({ origin: 'http://127.0.0.1:54991' }), expected).status, 403)
  assert.equal(checkWriteRequest(fakeReq({ 'sec-fetch-site': 'cross-site' }), expected).status, 403)
  assert.equal(checkWriteRequest(fakeReq({ 'sec-fetch-site': 'same-site' }), expected).status, 403)
  assert.equal(checkWriteRequest(fakeReq({ [WRITE_HEADER]: undefined }), expected).status, 403)
  assert.equal(checkWriteRequest(fakeReq({ [WRITE_HEADER]: 'other' }), expected).status, 403)
  assert.equal(checkWriteRequest(fakeReq({ 'content-type': 'text/plain' }), expected).status, 415)
  assert.equal(checkWriteRequest(fakeReq({ 'content-type': 'application/json; charset=utf-8' }), expected).ok, true)
  assert.equal(checkWriteRequest({ method: 'GET', headers: fakeReq().headers }, expected).status, 405)
  assert.equal(checkWriteRequest(fakeReq({ 'content-length': String(MAX_BODY_BYTES + 1) }), expected).status, 413)
  assert.equal(checkWriteRequest(fakeReq(), undefined).ok, false)
})

test('M4 HTTP body: 只解析有限大小 JSON（>16KB→413，非法 JSON→400）', async () => {
  const ok = await readJsonBody(Readable.from([Buffer.from('{"action":"queue","op":"skip","versions":["0.4.0-rc.1"]}')]))
  assert.equal(ok.action, 'queue'); assert.equal(ok.op, 'skip')
  await assert.rejects(() => readJsonBody(Readable.from([Buffer.from('{bad')])), (e) => e.status === 400)
  const big = JSON.stringify({ action: 'queue', pad: 'x'.repeat(MAX_BODY_BYTES + 100) })
  await assert.rejects(() => readJsonBody(Readable.from([Buffer.from(big)])), (e) => e.status === 413)
  // 分块累计超限
  const chunk = Buffer.alloc(6000, 0x61)
  await assert.rejects(() => readJsonBody(Readable.from([chunk, chunk, chunk])), (e) => e.status === 413)
})

test('M4 client.js 语法/关键实现（可在浏览器模块表加载；含自动弹窗、POST 头、版本队列、只读说明）', () => {
  const src = fs.readFileSync('client.js', 'utf8')
  assert.doesNotThrow(() => new Function(src)) // 仅解析语法，不执行（不依赖 window）
  assert.ok(src.includes("window.__ModuleLoader__.load({"))
  assert.ok(src.includes("id: '@local/dsh-plugin-compat-doctor'"))
  assert.ok(src.includes("name: 'shell.overlay'"))
  assert.ok(src.includes("x-compat-doctor-action"))
  assert.ok(src.includes("action: 'queue'"))
  assert.ok(src.includes("mode=versions"))
  assert.ok(src.includes('版本待处理队列'))
  assert.ok(src.includes('尚未修改任何代码'))
  assert.ok(src.includes('autoOpenedThisProcess'))
  const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'))
  assert.equal(pkg.exports['./client'], './client.js')
  assert.ok(pkg.files.includes('client.js'))
  assert.equal(pkg.dsh.client.platform, 'web')
  assert.equal(pkg.dsh.client.immediately, true)
})

import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  loadBuiltinKB,
  ensureQueueState,
  saveRegistrySnapshot,
  loadRegistrySnapshot,
  loadCatalog,
  versionPaths,
} from '../lib/versions/store.js'
import { DEFAULT_REGISTRY_TTL_MS, DEFAULT_REGISTRY_TIMEOUT_MS, registryFreshness, isRegistryStale, refreshRegistryIfStale, refreshRegistryAndCatalog, initializeVersionStoreOnActivate } from '../lib/versions/refresh.js'
import { checkWriteRequest, WRITE_ACTIONS, WRITE_HEADER, WRITE_HEADER_VALUE } from '../lib/versions/http.js'
import { apply } from '../index.js'

const kb = loadBuiltinKB()
const NOW = Date.parse('2027-01-01T12:00:00.000Z')
const OLD_FETCHED = '2026-12-31T00:00:00.000Z'
const FRESH_FETCHED = new Date(NOW - 60 * 60 * 1000).toISOString()
const ORIGIN = 'http://127.0.0.1:54990'

function tempDir() { return fs.mkdtempSync(path.join(os.tmpdir(), 'compat-refresh-')) }
function oldSnapshot(fetchedAt = OLD_FETCHED, versions = ['0.4.0-rc.1']) {
  const map = {}
  for (const version of versions) map[version] = { version, publishedAt: '2026-12-30T00:00:00.000Z', deprecated: null }
  return {
    name: '@deepseek-ai/dsh', fetchedAt, source: 'fake-old', latest: '0.4.0-rc.1', next: '0.4.0-rc.1',
    distTags: { latest: '0.4.0-rc.1' }, versions: Object.values(map), times: {},
  }
}
function registryDoc(versions = ['0.4.0-rc.1', '0.4.0-rc.2']) {
  const map = {}
  const time = { created: '2026-12-01T00:00:00.000Z', modified: '2027-01-01T00:00:00.000Z' }
  for (const version of versions) {
    map[version] = { version, name: '@deepseek-ai/dsh' }
    time[version] = version === '0.4.0-rc.2' ? '2027-01-01T00:00:00.000Z' : '2026-12-30T00:00:00.000Z'
  }
  return { 'dist-tags': { latest: '0.4.0-rc.2', next: '0.4.0-rc.2' }, versions: map, time }
}
function fakeFetch(doc = registryDoc()) {
  const fn = async (url, init = {}) => {
    fn.calls.push({ url: String(url), method: init.method, hasSignal: Boolean(init.signal) })
    return new Response(JSON.stringify(doc), { status: 200, headers: { 'content-type': 'application/json' } })
  }
  fn.calls = []
  return fn
}

test('M5 freshness: 默认 TTL 6h；缺失/非法/过期/边界视为 stale；新鲜或未来时间不 stale', () => {
  assert.equal(DEFAULT_REGISTRY_TTL_MS, 6 * 60 * 60 * 1000)
  assert.equal(DEFAULT_REGISTRY_TIMEOUT_MS, 9000)
  assert.equal(isRegistryStale(null, { now: NOW }), true)
  assert.equal(isRegistryStale({}, { now: NOW }), true)
  assert.equal(isRegistryStale({ fetchedAt: 'not-a-date' }, { now: NOW }), true)
  const fresh = registryFreshness({ fetchedAt: FRESH_FETCHED }, { now: NOW })
  assert.equal(fresh.stale, false)
  assert.equal(fresh.ageMs, 60 * 60 * 1000)
  assert.equal(isRegistryStale({ fetchedAt: new Date(NOW - DEFAULT_REGISTRY_TTL_MS).toISOString() }, { now: NOW }), true) // 恰好 6h 边界算过期
  assert.equal(isRegistryStale({ fetchedAt: new Date(NOW - DEFAULT_REGISTRY_TTL_MS + 1).toISOString() }, { now: NOW }), false)
  assert.equal(isRegistryStale({ fetchedAt: new Date(NOW + 10 * 60 * 1000).toISOString() }, { now: NOW }), false) // 未来时间：不反复联网
  assert.equal(isRegistryStale({ fetchedAt: FRESH_FETCHED }, { now: NOW, ttlMs: 30 * 60 * 1000 }), true) // 可配 TTL
})

test('M5 fresh：快照未过期不发 fetch，不重写 registry-snapshot；仍可建视图/保存 catalog', async () => {
  const dir = tempDir()
  try {
    const snap = oldSnapshot(FRESH_FETCHED)
    saveRegistrySnapshot(dir, snap)
    const fetchImpl = async () => { throw new Error('fresh snapshot must not fetch') }
    const res = await refreshRegistryIfStale({ dataDir: dir, snapshot: snap, now: NOW, ttlMs: DEFAULT_REGISTRY_TTL_MS, fetchImpl })
    assert.equal(res.attempted, false)
    assert.equal(res.refreshed, false)
    assert.equal(res.ok, true)
    assert.equal(res.error, null)
    assert.deepEqual(loadRegistrySnapshot(dir), snap)
    const out = await refreshRegistryAndCatalog({ dataDir: dir, kb, now: NOW, ttlMs: DEFAULT_REGISTRY_TTL_MS, fetchImpl })
    assert.equal(out.refreshInfo.attempted, false)
    assert.equal(out.refreshInfo.refreshed, false)
    assert.equal(out.view.registry.fetchedAt, FRESH_FETCHED)
    assert.ok(loadCatalog(dir))
    assert.equal(loadCatalog(dir).registry.fetchedAt, FRESH_FETCHED)
    assert.deepEqual(loadRegistrySnapshot(dir), snap)
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
})

test('M5 stale→fetch：过期快照会 probe 一次并保存新快照；force 对新鲜快照也强制刷新', async () => {
  const dir = tempDir()
  try {
    const snap = oldSnapshot()
    saveRegistrySnapshot(dir, snap)
    const fetchImpl = fakeFetch()
    const res = await refreshRegistryIfStale({ dataDir: dir, snapshot: snap, now: NOW, ttlMs: DEFAULT_REGISTRY_TTL_MS, fetchImpl })
    assert.equal(res.attempted, true)
    assert.equal(res.refreshed, true)
    assert.equal(res.ok, true)
    assert.equal(res.stale, true)
    assert.equal(fetchImpl.calls.length, 1)
    assert.equal(fetchImpl.calls[0].method, 'GET')
    assert.equal(fetchImpl.calls[0].hasSignal, true)
    assert.ok(res.snapshot.fetchedAt && res.snapshot.fetchedAt !== OLD_FETCHED)
    assert.ok(res.snapshot.versions.some((v) => v.version === '0.4.0-rc.2'))
    assert.equal(loadRegistrySnapshot(dir).fetchedAt, res.snapshot.fetchedAt)
    // force=true 即使当前快照新鲜也再探测一次
    const freshSnap = res.snapshot
    const forced = await refreshRegistryIfStale({ dataDir: dir, snapshot: freshSnap, now: NOW, fetchImpl, force: true })
    assert.equal(forced.attempted, true)
    assert.equal(forced.refreshed, true)
    assert.equal(fetchImpl.calls.length, 2)
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
})

test('M5 激活初始化（stale）：用新快照重建并保存 catalog；rc2 进入候选、unseen 与 prompt/catalog summary', async () => {
  const dir = tempDir()
  try {
    const snap = oldSnapshot()
    saveRegistrySnapshot(dir, snap)
    const fetchImpl = fakeFetch()
    const out = await initializeVersionStoreOnActivate({ dataDir: dir, kb, now: NOW, ttlMs: DEFAULT_REGISTRY_TTL_MS, timeoutMs: DEFAULT_REGISTRY_TIMEOUT_MS, fetchImpl })
    assert.equal(fetchImpl.calls.length, 1)
    assert.equal(out.refreshInfo.attempted, true)
    assert.equal(out.refreshInfo.refreshed, true)
    assert.equal(out.refreshInfo.ok, true)
    const fresh = out.refreshInfo.snapshot
    const disk = loadRegistrySnapshot(dir)
    assert.equal(disk.fetchedAt, fresh.fetchedAt)
    assert.ok(disk.versions.some((v) => v.version === '0.4.0-rc.2'))
    const cat = loadCatalog(dir)
    assert.equal(cat.registry.fetchedAt, fresh.fetchedAt)
    assert.notEqual(cat.registry.fetchedAt, OLD_FETCHED)
    const rc2 = cat.versions.find((v) => v.version === '0.4.0-rc.2')
    assert.ok(rc2)
    assert.equal(rc2.status, 'unknown')
    assert.equal(rc2.source, 'registry-metadata')
    assert.equal(cat.prompt.shouldShow, true)
    assert.ok(cat.prompt.items.some((i) => i.version === '0.4.0-rc.2' && i.isNew === true))
    assert.equal(cat.summary.unseen, out.view.summary.unseen)
    assert.equal(cat.summary.candidateCount, out.view.summary.candidateCount)
    assert.ok(cat.summary.unseen >= 1 && cat.summary.candidateCount >= cat.summary.unseen)
    assert.deepEqual(cat.summary, out.view.summary)
    // 新快照的 registryOnly 至少含 rc2（KB 无其文档）
    assert.ok(cat.summary.registryOnly >= 1)
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
})

test('M5 fetch失败：保留旧快照/不覆盖文件，仍用旧快照建视图并保存 catalog，不抛错', async () => {
  const dir = tempDir()
  try {
    const snap = oldSnapshot()
    saveRegistrySnapshot(dir, snap)
    const before = fs.readFileSync(versionPaths(dir).registrySnapshot, 'utf8')
    const fetchImpl = async () => new Response('bad gateway', { status: 502 })
    const out = await initializeVersionStoreOnActivate({ dataDir: dir, kb, now: NOW, ttlMs: DEFAULT_REGISTRY_TTL_MS, timeoutMs: DEFAULT_REGISTRY_TIMEOUT_MS, fetchImpl })
    assert.equal(out.refreshInfo.attempted, true)
    assert.equal(out.refreshInfo.refreshed, false)
    assert.equal(out.refreshInfo.ok, false)
    assert.match(String(out.refreshInfo.error), /HTTP 502/u)
    assert.equal(fs.readFileSync(versionPaths(dir).registrySnapshot, 'utf8'), before)
    assert.equal(loadRegistrySnapshot(dir).fetchedAt, OLD_FETCHED)
    assert.equal(out.view.registry.fetchedAt, OLD_FETCHED)
    assert.ok(!out.view.versions.some((v) => v.version === '0.4.0-rc.2'))
    const cat = loadCatalog(dir)
    assert.ok(cat)
    assert.equal(cat.registry.fetchedAt, OLD_FETCHED)
    assert.ok(!cat.versions.some((v) => v.version === '0.4.0-rc.2'))
    assert.deepEqual(cat.prompt, out.view.prompt)
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
})

test('M5 fetch超时：受 timeoutMs 有界约束，回退旧快照仍建视图/catalog', async () => {
  const dir = tempDir()
  try {
    const snap = oldSnapshot()
    saveRegistrySnapshot(dir, snap)
    const never = () => new Promise(() => {}) // 故意不响应 abort 的注入 fetch
    const started = Date.now()
    const out = await initializeVersionStoreOnActivate({ dataDir: dir, kb, now: NOW, ttlMs: DEFAULT_REGISTRY_TTL_MS, timeoutMs: 40, fetchImpl: never })
    const elapsed = Date.now() - started
    assert.ok(elapsed < 1000, `timeout should be bounded, took ${elapsed}ms`)
    assert.equal(out.refreshInfo.attempted, true)
    assert.equal(out.refreshInfo.refreshed, false)
    assert.equal(out.refreshInfo.ok, false)
    assert.match(String(out.refreshInfo.error), /超时/u)
    assert.equal(loadRegistrySnapshot(dir).fetchedAt, OLD_FETCHED)
    assert.equal(loadCatalog(dir).registry.fetchedAt, OLD_FETCHED)
    assert.ok(loadCatalog(dir).versions.some((v) => v.version === '0.4.0-rc.1'))
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
})

test('M5 HTTP 守卫：refresh-registry 必须带同源头；默认仍只接受 queue；action 与 header 必须匹配', async () => {
  assert.deepEqual([...WRITE_ACTIONS], ['queue', 'refresh-registry'])
  const base = { 'content-type': 'application/json', origin: ORIGIN, 'sec-fetch-site': 'same-origin', [WRITE_HEADER]: 'refresh-registry' }
  const req = (over = {}) => ({ method: 'POST', headers: { ...base, ...over } })
  assert.equal(checkWriteRequest(req(), ORIGIN, WRITE_ACTIONS).ok, true)
  assert.equal(checkWriteRequest(req(), ORIGIN).ok, false) // 默认 allowed 只有 queue：refresh header 被拒
  assert.equal(checkWriteRequest(req({ [WRITE_HEADER]: WRITE_HEADER_VALUE }), ORIGIN).ok, true)
  assert.equal(checkWriteRequest(req({ origin: 'http://evil.example' }), ORIGIN, WRITE_ACTIONS).status, 403)
  assert.equal(checkWriteRequest(req({ origin: undefined }), ORIGIN, WRITE_ACTIONS).status, 403)
  assert.equal(checkWriteRequest(req({ 'sec-fetch-site': 'cross-site' }), ORIGIN, WRITE_ACTIONS).status, 403)
  assert.equal(checkWriteRequest(req({ [WRITE_HEADER]: undefined }), ORIGIN, WRITE_ACTIONS).status, 403)
  assert.equal(checkWriteRequest(req({ 'content-type': 'text/plain' }), ORIGIN, WRITE_ACTIONS).status, 415)
  assert.equal(checkWriteRequest(req({ 'content-length': String(16 * 1024 + 1) }), ORIGIN, WRITE_ACTIONS).status, 413)
  assert.equal(checkWriteRequest({ method: 'GET', headers: base }, ORIGIN, WRITE_ACTIONS).status, 405)
  assert.equal(checkWriteRequest(req(), undefined, WRITE_ACTIONS).ok, false)
})

function captureRoute() {
  let route = null
  const ctx = {
    tools: { register() { return () => {} } },
    get(name) {
      if (name === 'webServer') return { register(r) { route = r; return () => {} }, getOrigin() { return ORIGIN } }
      return undefined
    },
    effect(fn) { return fn() },
  }
  apply(ctx, { reportDir: captureTempDir, runOnActivate: false })
  assert.ok(route && typeof route.handler === 'function')
  return route.handler
}
let captureTempDir = null
function bodyReq(payload, headers = {}) {
  const req = {
    method: 'POST', url: '/compat-doctor/api',
    headers: { 'content-type': 'application/json', origin: ORIGIN, 'sec-fetch-site': 'same-origin', host: '127.0.0.1:54990', ...headers },
  }
  const text = typeof payload === 'string' ? payload : JSON.stringify(payload)
  req[Symbol.asyncIterator] = async function* () { yield Buffer.from(text) }
  return req
}
function fakeRes() {
  const out = { status: null, headers: {}, body: '' }
  return {
    out,
    writeHead(status, headers) { out.status = status; Object.assign(out.headers, headers) },
    end(body) { out.body = body == null ? '' : String(body) },
  }
}
async function callRoute(handler, req) { const res = fakeRes(); await handler(req, res); return { status: res.out.status, headers: res.out.headers, body: res.out.body, json: (() => { try { return JSON.parse(res.out.body) } catch { return null } })() } }

test('M5 GET mode=versions 纯读：不联网、不写 queue/catalog/snapshot；POST refresh-registry 走守卫并更新快照/catalog', async () => {
  const dir = tempDir()
  captureTempDir = dir
  const origFetch = globalThis.fetch
  try {
    saveRegistrySnapshot(dir, oldSnapshot())
    ensureQueueState(dir)
    const queueBefore = fs.readFileSync(versionPaths(dir).queue, 'utf8')
    const snapBefore = fs.readFileSync(versionPaths(dir).registrySnapshot, 'utf8')
    const handler = captureRoute()
    let getCalls = 0
    globalThis.fetch = async () => { getCalls += 1; throw new Error('GET must not fetch') }
    const get = await callRoute(handler, { method: 'GET', url: '/compat-doctor/api?mode=versions', headers: {} })
    assert.equal(get.status, 200)
    assert.equal(get.json.ok, true)
    assert.equal(get.json.readOnly, true)
    assert.equal(get.json.registry.fetchedAt, OLD_FETCHED)
    assert.equal(getCalls, 0)
    assert.equal(fs.readFileSync(versionPaths(dir).queue, 'utf8'), queueBefore)
    assert.equal(fs.readFileSync(versionPaths(dir).registrySnapshot, 'utf8'), snapBefore)
    assert.equal(fs.existsSync(versionPaths(dir).catalog), false)

    // 无正确自定义头/跨源 → 守卫拒绝
    const fetchImpl = fakeFetch()
    globalThis.fetch = fetchImpl
    const noHeader = await callRoute(handler, bodyReq({ action: 'refresh-registry', force: true }, { [WRITE_HEADER]: undefined }))
    assert.equal(noHeader.status, 403)
    const cross = await callRoute(handler, bodyReq({ action: 'refresh-registry', force: true }, { origin: 'http://evil.example' }))
    assert.equal(cross.status, 403)
    const wrongHeader = await callRoute(handler, bodyReq({ action: 'refresh-registry', force: true }, { [WRITE_HEADER]: 'queue' }))
    assert.equal(wrongHeader.status, 403)
    assert.equal(fetchImpl.calls.length, 0)

    // 正确 refresh POST force:true → 新快照+catalog+紧凑视图+prompt 含 rc2
    const post = await callRoute(handler, bodyReq({ action: 'refresh-registry', force: true }, { [WRITE_HEADER]: 'refresh-registry' }))
    assert.equal(post.status, 200, post.body)
    assert.equal(post.json.ok, true)
    assert.equal(post.json.action, 'refresh-registry')
    assert.equal(post.json.refreshed, true)
    assert.equal(post.json.attempted, true)
    assert.equal(post.json.registryRefresh.ok, true)
    assert.equal(fetchImpl.calls.length, 1)
    assert.equal(fetchImpl.calls[0].method, 'GET')
    const newFetched = post.json.registry.fetchedAt
    assert.ok(newFetched && newFetched !== OLD_FETCHED)
    assert.equal(loadRegistrySnapshot(dir).fetchedAt, newFetched)
    const cat = loadCatalog(dir)
    assert.equal(cat.registry.fetchedAt, newFetched)
    assert.ok(cat.versions.some((v) => v.version === '0.4.0-rc.2'))
    assert.ok(cat.prompt.items.some((i) => i.version === '0.4.0-rc.2' && i.isNew === true))
    assert.ok(post.json.prompt.items.some((i) => i.version === '0.4.0-rc.2' && i.isNew === true))
    assert.ok(post.json.versions.some((v) => v.version === '0.4.0-rc.2'))
    assert.ok(post.json.allVersionsCount >= cat.versions.length)

    // 刚刷新后 force:false → 服务端 TTL 节流：不再 fetch，仍返回当前视图
    const throttled = await callRoute(handler, bodyReq({ action: 'refresh-registry', force: false }, { [WRITE_HEADER]: 'refresh-registry' }))
    assert.equal(throttled.status, 200)
    assert.equal(throttled.json.refreshed, false)
    assert.equal(throttled.json.attempted, false)
    assert.equal(throttled.json.registryRefresh.ok, true)
    assert.equal(fetchImpl.calls.length, 1)
  } finally {
    globalThis.fetch = origFetch
    fs.rmSync(dir, { recursive: true, force: true })
    captureTempDir = null
  }
})

test('M5 POST refresh-registry 上游失败：HTTP 200 保留旧视图并明确 registryRefresh.ok=false；catalog/旧快照不变', async () => {
  const dir = tempDir()
  captureTempDir = dir
  const origFetch = globalThis.fetch
  try {
    saveRegistrySnapshot(dir, oldSnapshot())
    ensureQueueState(dir)
    const handler = captureRoute()
    globalThis.fetch = async () => new Response('down', { status: 503 })
    const res = await callRoute(handler, bodyReq({ action: 'refresh-registry', force: true }, { [WRITE_HEADER]: 'refresh-registry' }))
    assert.equal(res.status, 200)
    assert.equal(res.json.ok, true)
    assert.equal(res.json.refreshed, false)
    assert.equal(res.json.attempted, true)
    assert.equal(res.json.registryRefresh.ok, false)
    assert.match(String(res.json.registryRefresh.error), /HTTP 503/u)
    assert.equal(res.json.registry.fetchedAt, OLD_FETCHED)
    assert.equal(loadRegistrySnapshot(dir).fetchedAt, OLD_FETCHED)
    assert.equal(loadCatalog(dir).registry.fetchedAt, OLD_FETCHED)
  } finally {
    globalThis.fetch = origFetch
    fs.rmSync(dir, { recursive: true, force: true })
    captureTempDir = null
  }
})

test('M5 客户端行为：上次检查（本地时间+相对时间）与 mergeChoices 保留已有选择、只补新版本', () => {
  let mod = null
  const fakeWindow = { __ModuleLoader__: { load(def) {
    mod = def.factory(() => ({ createElement() {}, useState() {}, useEffect() {}, useCallback() {}, useRef() {} }))
  } } }
  const src = fs.readFileSync('client.js', 'utf8')
  new Function('window', src)(fakeWindow)
  assert.ok(mod)
  assert.equal(mod.T.lastChecked, '上次检查：')
  const now = Date.parse('2027-01-02T01:00:00.000Z')
  const old = new Date(now - 7 * 60 * 60 * 1000).toISOString()
  const fresh = new Date(now - 5 * 60 * 1000).toISOString()
  assert.equal(mod.isRegistryExpired(old, now), true)
  assert.equal(mod.isRegistryExpired(fresh, now), false)
  assert.equal(mod.isRegistryExpired(null, now), true)
  assert.match(mod.fmtLastChecked(fresh, now), /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}（5 分钟前）$/u)
  assert.equal(mod.T.lastChecked + mod.fmtLastChecked(fresh, now), '上次检查：' + mod.fmtLastChecked(fresh, now))
  assert.equal(mod.fmtRelative(fresh, now), '5 分钟前')
  assert.equal(mod.fmtRelative(old, now), '7 小时前')
  assert.equal(mod.fmtLastChecked(null, now), '从未检查')
  const data = { prompt: { items: [{ version: '0.4.0-rc.1', status: 'seen' }, { version: '0.4.0-rc.2', status: 'unknown' }] } }
  const merged = mod.mergeChoices({ '0.4.0-rc.1': 'adapt' }, data)
  assert.equal(merged['0.4.0-rc.1'], 'adapt') // 已有选择不被重置
  assert.equal(merged['0.4.0-rc.2'], null) // 新版本补默认
  const again = mod.mergeChoices(merged, data)
  assert.equal(again, merged) // 无新版本时保持同一引用
})

test('M5 客户端静态检查：POST refresh + 上次检查文本 + 延迟 re-fetch + 不重置 choices；版本一致 0.1.1', () => {
  const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'))
  assert.equal(pkg.version, '0.1.1')
  const indexSrc = fs.readFileSync('index.js', 'utf8')
  assert.match(indexSrc, /const VERSION = '0\.1\.1'/u)
  const src = fs.readFileSync('client.js', 'utf8')
  assert.doesNotThrow(() => new Function(src))
  assert.ok(src.includes("action: 'refresh-registry'"))
  assert.ok(src.includes("'x-compat-doctor-action': 'refresh-registry'"))
  assert.ok(src.includes('force: force === true'))
  assert.ok(src.includes("method: 'POST'"))
  assert.ok(src.includes('上次检查：'))
  assert.ok(src.includes('fmtLastChecked'))
  assert.ok(src.includes('FOLLOWUP_REFETCH_MS = 6500'))
  assert.ok(src.includes('setTimeout(() => {'))
  assert.ok(src.includes('interactedRef'))
  assert.ok(src.includes('mergeChoices'))
  assert.ok(src.includes('refreshRegistry(true)'))
  assert.ok(src.includes('if (isRegistryExpired(fetchedAt)'))
  // 服务端：GET persist:false；POST 白名单/守卫/动作分派；runOnActivate 用刷新初始化而非旧快照直接建视图。
  assert.ok(indexSrc.includes('versionViewFor({}, { persist: false })'))
  assert.ok(indexSrc.includes('checkWriteRequest(req, expectedOrigin, WRITE_ACTIONS)'))
  assert.ok(indexSrc.includes("body?.action === 'refresh-registry'") || indexSrc.includes("body.action === 'refresh-registry'"))
  assert.ok(indexSrc.includes('initializeVersionStoreOnActivate'))
  assert.ok(indexSrc.includes('last-registry-refresh-error.txt'))
})

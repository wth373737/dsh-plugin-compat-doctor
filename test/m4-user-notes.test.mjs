import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { apply } from '../index.js'
import { loadBuiltinKB, ensureQueueState, loadQueueState, versionPaths } from '../lib/versions/store.js'
import { applyQueueAction } from '../lib/versions/actions.js'
import { MAX_NOTE_LENGTH, NOTES_FILE, userNotesPath, loadUserNotes, saveUserNotes, buildUserNotesView, validateNoteValue } from '../lib/versions/notes.js'
import { checkWriteRequest, MAX_BODY_BYTES, WRITE_HEADER, WRITE_HEADER_VALUE } from '../lib/versions/http.js'

const kb = loadBuiltinKB()
const ORIGIN = 'http://127.0.0.1:54990'
function tempDir() { return fs.mkdtempSync(path.join(os.tmpdir(), 'compat-m4-notes-')) }
function loadPlugin(dir) {
  const tools = []
  let handler = null
  const ctx = {
    get(name) {
      if (name === 'webServer') return {
        register(config) { handler = config.handler; return () => {} },
        getOrigin: () => ORIGIN,
      }
      return undefined
    },
    tools: { register(t) { tools.push(t); return () => {} } },
    effect() { return () => {} },
  }
  apply(ctx, { reportDir: dir, persist: false, routeProbe: false })
  return { tools, handler, tool: (name) => tools.find((t) => t.name === name) }
}
function fakeRes() {
  const state = { status: 0, headers: null, text: '' }
  return { state, res: { writeHead(s, h) { state.status = s; state.headers = h }, end(t) { if (t !== undefined) state.text += String(t) } } }
}
function getReq(url) { return { method: 'GET', url, headers: { host: '127.0.0.1:54990' } } }
function postReq(body, overrides = {}) {
  const headers = { host: '127.0.0.1:54990', 'content-type': 'application/json', origin: ORIGIN, 'sec-fetch-site': 'same-origin', [WRITE_HEADER]: WRITE_HEADER_VALUE, ...overrides }
  return {
    method: 'POST', url: '/compat-doctor/api', headers,
    async *[Symbol.asyncIterator]() { yield Buffer.from(typeof body === 'string' ? body : JSON.stringify(body)) },
  }
}
async function call(handler, req) { const { res, state } = fakeRes(); await handler(req, res); let json = null; try { json = JSON.parse(state.text) } catch { /* text/markdown etc */ } return { status: state.status, json, text: state.text } }

test('M4 notes lib: version userNote trim/换行/中文/HTML 原样持久化；更新/清除；general 留言独立；文件只写 dataDir/user-notes.json', () => {
  const dir = tempDir()
  try {
    const html = '<img src=x onerror=alert(1)> & <script>alert("x")</script>\n第二行 中文'
    let res = saveUserNotes(dir, { userNotes: { '0.4.0-rc.1': '  ' + html + '  ' }, generalNote: '  给 AI 的通用留言  ' })
    assert.equal(res.ok, true); assert.equal(res.changed, true)
    assert.equal(fs.existsSync(userNotesPath(dir)), true)
    assert.equal(path.basename(userNotesPath(dir)), NOTES_FILE)
    const raw = JSON.parse(fs.readFileSync(userNotesPath(dir), 'utf8'))
    assert.equal(raw.versions['0.4.0-rc.1'].note, html) // trim 首尾但内部换行/HTML 原样
    assert.equal(raw.general.note, '给 AI 的通用留言')
    let loaded = loadUserNotes(dir)
    assert.equal(loaded.versions['0.4.0-rc.1'].note, html)
    assert.equal(loaded.general.note, '给 AI 的通用留言')
    const view = buildUserNotesView(loaded)
    assert.equal(view.generalNote, '给 AI 的通用留言'); assert.equal(view.versionNotes['0.4.0-rc.1'], html)
    assert.equal(view.aiVisible, true); assert.match(view.note, /AI 模型|模型能看到/u)
    // 更新版本留言，general 不变
    res = saveUserNotes(dir, { userNotes: { '0.4.0-rc.1': '更新后的留言' } })
    assert.equal(res.ok, true); loaded = loadUserNotes(dir)
    assert.equal(loaded.versions['0.4.0-rc.1'].note, '更新后的留言'); assert.equal(loaded.general.note, '给 AI 的通用留言')
    // 空串清除版本留言，general 仍保留
    res = saveUserNotes(dir, { userNotes: { '0.4.0-rc.1': '   ' } })
    assert.equal(res.ok, true); assert.deepEqual(res.cleared, ['0.4.0-rc.1'])
    loaded = loadUserNotes(dir); assert.equal(loaded.versions['0.4.0-rc.1'], undefined); assert.equal(loaded.general.note, '给 AI 的通用留言')
    // 清除 general
    res = saveUserNotes(dir, { generalNote: '' }); assert.equal(res.ok, true); assert.deepEqual(res.cleared, ['general'])
    loaded = loadUserNotes(dir); assert.equal(loaded.general, null); assert.equal(buildUserNotesView(loaded).generalNote, '')
    // 损坏/非对象 JSON 读取安全退回空（不写）
    fs.writeFileSync(userNotesPath(dir), '{broken')
    assert.deepEqual(loadUserNotes(dir).versions, {})
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
})

test('M4 notes 校验: 非字符串/数组/对象/超长拒绝且不改旧文件；空=清除；恰好 max 接受；非法版本拒绝', () => {
  const dir = tempDir()
  try {
    assert.equal(saveUserNotes(dir, { userNotes: { '0.4.0-rc.1': '旧值' } }).ok, true)
    const before = fs.readFileSync(userNotesPath(dir), 'utf8')
    for (const bad of [123, null, true, {}, [], ['x'], undefined]) {
      const res = saveUserNotes(dir, { userNotes: { '0.4.0-rc.1': bad } })
      assert.equal(res.ok, false, 'non-string must reject: ' + JSON.stringify(bad))
    }
    assert.equal(saveUserNotes(dir, { userNotes: { '0.4.0-rc.1': 'x'.repeat(MAX_NOTE_LENGTH + 1) } }).ok, false)
    assert.equal(saveUserNotes(dir, { generalNote: 'y'.repeat(MAX_NOTE_LENGTH + 1) }).ok, false)
    assert.equal(saveUserNotes(dir, { userNotes: 'not-object' }).ok, false)
    assert.equal(saveUserNotes(dir, { userNotes: [] }).ok, false)
    assert.equal(saveUserNotes(dir, { userNotes: { 'not-a-version': 'hello' } }).ok, false)
    assert.equal(saveUserNotes(dir, { userNotes: { '0.4.0-rc.1': 'ok', '0.4.0-alpha.1': 42 } }).ok, false) // 整批拒绝
    assert.equal(fs.readFileSync(userNotesPath(dir), 'utf8'), before) // 旧文件未改变
    assert.equal(loadUserNotes(dir).versions['0.4.0-rc.1'].note, '旧值')
    assert.equal(saveUserNotes(dir, {}).ok, false) // 没东西可存
    assert.equal(validateNoteValue('  ' + 'z'.repeat(MAX_NOTE_LENGTH) + '  ').value.length, MAX_NOTE_LENGTH)
    assert.equal(saveUserNotes(dir, { userNotes: { '0.4.0-rc.1': 'z'.repeat(MAX_NOTE_LENGTH) } }).ok, true)
    // saveUserNotes 未传 general 时不动 general；传入空串清除
    assert.equal(saveUserNotes(dir, { generalNote: 'g' }).ok, true)
    assert.equal(saveUserNotes(dir, { userNotes: { '0.4.0-rc.1': 'z' } }).ok, true)
    assert.equal(loadUserNotes(dir).general.note, 'g')
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
})

test('M4 queue action + 留言：先校验留言；非法留言不改队列；合法则 queue.json 与 user-notes.json 同时落盘；unskip 仅改状态不改文件', () => {
  const dir = tempDir()
  try {
    ensureQueueState(dir)
    const qBefore = fs.readFileSync(versionPaths(dir).queue, 'utf8')
    let res = applyQueueAction({ dataDir: dir, kb, op: 'skip', versions: ['0.4.0-rc.1'], userNotes: { '0.4.0-rc.1': 'x'.repeat(MAX_NOTE_LENGTH + 5) } })
    assert.equal(res.ok, false)
    assert.equal(fs.readFileSync(versionPaths(dir).queue, 'utf8'), qBefore) // 队列未改
    assert.equal(fs.existsSync(userNotesPath(dir)), false)
    assert.equal(loadQueueState(dir).versions['0.4.0-rc.1'], undefined)
    // 合法：skip + userNote + generalNote
    res = applyQueueAction({ dataDir: dir, kb, op: 'skip', versions: ['0.4.0-rc.1'], userNotes: { '0.4.0-rc.1': '  等我看完日志  ' }, generalNote: '请先不要改文件' })
    assert.equal(res.ok, true)
    assert.equal(res.changed[0].to, 'skipped')
    assert.equal(res.userNotes.versionNotes['0.4.0-rc.1'], '等我看完日志')
    assert.equal(res.userNotes.generalNote, '请先不要改文件')
    assert.equal(loadQueueState(dir).versions['0.4.0-rc.1'].status, 'skipped')
    assert.equal(JSON.parse(fs.readFileSync(userNotesPath(dir), 'utf8')).versions['0.4.0-rc.1'].note, '等我看完日志')
    // 幂等 skip 仍可更新留言
    res = applyQueueAction({ dataDir: dir, kb, op: 'skip', versions: ['0.4.0-rc.1'], userNotes: { '0.4.0-rc.1': '第二条' } })
    assert.equal(res.ok, true); assert.equal(res.changed.length, 0); assert.equal(res.userNotes.versionNotes['0.4.0-rc.1'], '第二条')
    // unskip（撤回请求/重新考虑）不改留言
    res = applyQueueAction({ dataDir: dir, kb, op: 'unskip', versions: ['0.4.0-rc.1'] })
    assert.equal(res.ok, true); assert.equal(res.changed[0].to, 'seen')
    assert.equal(res.userNotes.versionNotes['0.4.0-rc.1'], '第二条'); assert.equal(res.userNotes.generalNote, '请先不要改文件')
    assert.equal(loadQueueState(dir).versions['0.4.0-rc.1'].status, 'seen')
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
})

test('M4 AI 可见（工具级）：compat_user_note 写入 → compat_user_notes 与 compat_versions 输出真含 marker；queue tool 接 userNotes；超长不改旧文件', async () => {
  const dir = tempDir()
  try {
    const { tool, tools } = loadPlugin(dir)
    assert.ok(tools.some((t) => t.name === 'compat_user_note'))
    assert.ok(tools.some((t) => t.name === 'compat_user_notes'))
    const noteTool = tool('compat_user_note'); const readTool = tool('compat_user_notes'); const versionsTool = tool('compat_versions'); const queueTool = tool('compat_queue_action')
    assert.match(readTool.description, /AI 模型|模型能看|给 AI|用户/u)
    assert.match(noteTool.description, /用户给 AI|AI 能|AI 模型/u)
    let r = await noteTool.execute({ note: '  VERSION_MARKER_请优先检查 A 项 <img src=x onerror=alert(1)>  ', version: '0.4.0-rc.1' })
    assert.equal(r.ok, true); assert.equal(r.scope, 'version'); assert.equal(r.versionNotes['0.4.0-rc.1'], 'VERSION_MARKER_请优先检查 A 项 <img src=x onerror=alert(1)>')
    r = await noteTool.execute({ note: 'GENERAL_MARKER_保持只读，先给证据' })
    assert.equal(r.ok, true); assert.equal(r.scope, 'general'); assert.equal(r.generalNote, 'GENERAL_MARKER_保持只读，先给证据')
    assert.equal(fs.existsSync(path.join(dir, NOTES_FILE)), true)
    // 模型实际调用只读工具
    const read = await readTool.execute({})
    assert.equal(read.ok, true); assert.equal(read.readOnly, true)
    assert.equal(read.generalNote, 'GENERAL_MARKER_保持只读，先给证据')
    assert.equal(read.versionNotes['0.4.0-rc.1'], 'VERSION_MARKER_请优先检查 A 项 <img src=x onerror=alert(1)>')
    assert.ok(JSON.stringify(read).includes('GENERAL_MARKER_保持只读，先给证据'))
    assert.ok(JSON.stringify(read).includes('VERSION_MARKER_请优先检查 A 项'))
    assert.ok(read.notes.some((n) => n.scope === 'general' && n.note.includes('GENERAL_MARKER')))
    assert.ok(read.notes.some((n) => n.scope === 'version' && n.version === '0.4.0-rc.1' && n.note.includes('VERSION_MARKER')))
    // compat_versions 也返回 userNotes（AI 可见）
    const v = await versionsTool.execute({})
    assert.equal(v.ok, true)
    assert.equal(v.userNotes.generalNote, 'GENERAL_MARKER_保持只读，先给证据')
    assert.equal(v.userNotes.versionNotes['0.4.0-rc.1'], 'VERSION_MARKER_请优先检查 A 项 <img src=x onerror=alert(1)>')
    assert.ok(JSON.stringify(v.userNotes).includes('VERSION_MARKER_请优先检查 A 项'))
    assert.ok(v.outputs.notesPath.endsWith(NOTES_FILE))
    // 单版本 detail 也能看到该版本留言
    const d = await versionsTool.execute({ version: '0.4.0-rc.1' })
    assert.equal(d.ok, true); assert.equal(d.userNotes.versionNote, 'VERSION_MARKER_请优先检查 A 项 <img src=x onerror=alert(1)>')
    // queue 工具接收 userNotes + generalNote 并返回给 AI
    const q = await queueTool.execute({ op: 'skip', versions: ['0.4.0-alpha.1'], userNotes: { '0.4.0-alpha.1': '  QUEUE_TOOL_MARKER  ' }, generalNote: 'QUEUE_GENERAL_MARKER' })
    assert.equal(q.ok, true)
    assert.equal(loadQueueState(dir).versions['0.4.0-alpha.1'].status, 'skipped')
    assert.equal(q.userNotes.versionNotes['0.4.0-alpha.1'], 'QUEUE_TOOL_MARKER')
    assert.equal(q.userNotes.generalNote, 'QUEUE_GENERAL_MARKER')
    assert.equal((await readTool.execute({})).versionNotes['0.4.0-alpha.1'], 'QUEUE_TOOL_MARKER')
    // 超长 note 工具拒绝且不改旧文件
    const before = fs.readFileSync(userNotesPath(dir), 'utf8')
    const bad = await noteTool.execute({ note: 'x'.repeat(MAX_NOTE_LENGTH + 1), version: '0.4.0-rc.1' })
    assert.equal(bad.ok, false); assert.match(bad.error, /too long|max|最长/u)
    assert.equal(fs.readFileSync(userNotesPath(dir), 'utf8'), before)
    // 非字符串 / 非法版本拒绝
    assert.equal((await noteTool.execute({ note: 123 })).ok, false)
    assert.equal((await noteTool.execute({ note: 'ok', version: 'bogus' })).ok, false)
    // 清除（空串）并返回
    const cleared = await noteTool.execute({ note: '   ', version: '0.4.0-rc.1' })
    assert.equal(cleared.ok, true); assert.deepEqual(cleared.cleared, ['0.4.0-rc.1'])
    assert.equal((await readTool.execute({})).versionNotes['0.4.0-rc.1'], undefined)
    // general 仍保留，直到显式清除
    assert.equal((await readTool.execute({})).generalNote, 'QUEUE_GENERAL_MARKER')
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
})

test('M4 HTTP：action:"note"、queue.userNotes/userNote/generalNote、mode=notes/versions 返回留言；同源守卫/16KB/校验沿用', async () => {
  const dir = tempDir()
  try {
    const { handler } = loadPlugin(dir)
    // action:note 版本留言（同源头 + JSON）
    let r = await call(handler, postReq({ action: 'note', version: '0.4.0-rc.1', note: '  HTTP_VERSION_MARKER  ' }))
    assert.equal(r.status, 200); assert.equal(r.json.ok, true); assert.equal(r.json.versionNotes['0.4.0-rc.1'], 'HTTP_VERSION_MARKER')
    // action:note 通用留言
    r = await call(handler, postReq({ action: 'note', note: 'HTTP_GENERAL_MARKER' }))
    assert.equal(r.status, 200); assert.equal(r.json.generalNote, 'HTTP_GENERAL_MARKER')
    // GET notes
    r = await call(handler, getReq('/compat-doctor/api?mode=notes'))
    assert.equal(r.status, 200); assert.equal(r.json.ok, true); assert.equal(r.json.generalNote, 'HTTP_GENERAL_MARKER'); assert.equal(r.json.versionNotes['0.4.0-rc.1'], 'HTTP_VERSION_MARKER')
    // GET versions 也带 userNotes
    r = await call(handler, getReq('/compat-doctor/api?mode=versions'))
    assert.equal(r.status, 200); assert.equal(r.json.userNotes.generalNote, 'HTTP_GENERAL_MARKER'); assert.equal(r.json.userNotes.versionNotes['0.4.0-rc.1'], 'HTTP_VERSION_MARKER')
    // health 宣布 notes mode
    r = await call(handler, getReq('/compat-doctor/api?mode=health'))
    assert.equal(r.status, 200); assert.ok(r.json.modes.includes('notes')); assert.equal(r.json.readOnly, true)
    // queue action 带 userNotes + generalNote（同一次 POST）
    r = await call(handler, postReq({ action: 'queue', op: 'skip', versions: ['0.4.0-alpha.1'], userNotes: { '0.4.0-alpha.1': 'HTTP_QUEUE_NOTE' }, generalNote: 'HTTP_QUEUE_GENERAL' }))
    assert.equal(r.status, 200); assert.equal(r.json.ok, true)
    assert.equal(r.json.userNotes.versionNotes['0.4.0-alpha.1'], 'HTTP_QUEUE_NOTE'); assert.equal(r.json.userNotes.generalNote, 'HTTP_QUEUE_GENERAL')
    // userNote 简写（仅单版本）
    r = await call(handler, postReq({ action: 'queue', op: 'skip', versions: ['0.4.0-alpha.2'], userNote: 'HTTP_SHORTHAND' }))
    assert.equal(r.status, 200); assert.equal(r.json.userNotes.versionNotes['0.4.0-alpha.2'], 'HTTP_SHORTHAND')
    r = await call(handler, postReq({ action: 'queue', op: 'skip', versions: ['0.4.0-alpha.2', '0.4.0-alpha.3'], userNote: 'bad' }))
    assert.equal(r.status, 400); assert.match(r.json.error, /exactly one version/u)
    // 校验：超长 / 非字符串拒绝且不改旧留言
    const before = fs.readFileSync(userNotesPath(dir), 'utf8')
    r = await call(handler, postReq({ action: 'note', note: 'x'.repeat(MAX_NOTE_LENGTH + 1), version: '0.4.0-rc.1' }))
    assert.equal(r.status, 400); assert.match(r.json.error, /too long|max|最长/u)
    r = await call(handler, postReq({ action: 'note', note: 123 }))
    assert.equal(r.status, 400)
    r = await call(handler, postReq({ action: 'queue', op: 'skip', versions: ['0.4.0-rc.1'], userNotes: { '0.4.0-rc.1': 'ok', '0.4.0-alpha.3': 5 } }))
    assert.equal(r.status, 400)
    assert.equal(fs.readFileSync(userNotesPath(dir), 'utf8'), before)
    assert.equal(loadQueueState(dir).versions['0.4.0-rc.1'], undefined) // 队列也没被改
    // 同源守卫：坏 Origin / 缺自定义头 / cross-site / 非 JSON
    for (const headers of [
      { origin: 'http://evil.example' },
      { [WRITE_HEADER]: undefined },
      { [WRITE_HEADER]: 'other' },
      { 'sec-fetch-site': 'cross-site' },
      { 'content-type': 'text/plain' },
    ]) {
      r = await call(handler, postReq({ action: 'note', note: 'SHOULD_NOT_SAVE' }, headers))
      assert.ok([403, 415].includes(r.status), `guard expected 403/415 got ${r.status}`)
    }
    // GET 只读：不改变留言
    r = await call(handler, getReq('/compat-doctor/api?mode=notes'))
    assert.equal(r.status, 200)
    assert.equal(loadUserNotes(dir).versions['0.4.0-rc.1'].note, 'HTTP_VERSION_MARKER')
    assert.equal(loadUserNotes(dir).general.note, 'HTTP_QUEUE_GENERAL')
    // body >16KB 拒绝（413）
    const big = JSON.stringify({ action: 'note', note: 'x'.repeat(MAX_BODY_BYTES + 100) })
    r = await call(handler, postReq(big))
    assert.equal(r.status, 413)
    // 其他 action 拒绝
    r = await call(handler, postReq({ action: 'delete-everything' }))
    assert.equal(r.status, 400)
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
})

test('M4 client/UI 静态契约：真正 textarea（每版本+通用）、新文案、不再有旧“恢复”按钮、无 innerHTML/XSS 执行、API 新字段、长度上限', () => {
  const src = fs.readFileSync('client.js', 'utf8')
  assert.doesNotThrow(() => new Function(src))
  assert.ok(!/dangerouslySetInnerHTML|innerHTML\s*=/u.test(src))
  assert.ok(!/restore\s*:|T\.restore|\brestoreNote\b/u.test(src))
  assert.ok(!src.includes("status === 'pending' ? '待适配'"))
  assert.ok(src.includes("pending: '已请求，等待适配引擎'"))
  assert.ok(src.includes("skipped: '已跳过（保留在队列）'"))
  // 真实 textarea：React.createElement('textarea') 生成原生文本框；每版本/通用都有
  assert.ok(src.includes("h('textarea',"))
  assert.ok(src.includes("'data-note-version': it.version") && src.includes("'data-note-version': v.version"))
  assert.ok(src.includes("'data-note-general': '1'"))
  assert.ok(src.includes("className: 'cdm4-textarea'"))
  assert.ok(src.includes('NOTE_MAX = 1000'))
  assert.ok(src.includes('maxLength: NOTE_MAX'))
  // 新文案
  for (const s of ['已请求，等待适配引擎', '已跳过（保留在队列）', '撤回请求', '重新考虑', '不会恢复任何文件/配置/代码', '只是把状态改回「已看过(seen)」', '给 AI 的留言（不绑定版本）', 'compat_versions', 'compat_user_notes', 'user-notes.json', '保存留言', '模型能看到', '不要写密码/令牌']) assert.ok(src.includes(s), 'missing in client: ' + s)
  // API 契约
  assert.ok(src.includes("action: 'note'"))
  assert.ok(src.includes('userNotes'))
  assert.ok(src.includes('generalNote'))
  assert.ok(src.includes("'x-compat-doctor-action': 'queue'"))
  assert.ok(src.includes("action: 'queue'"))
  assert.ok(src.includes('mode=versions'))
  // package/README 声明同步
  const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'))
  assert.equal(pkg.exports['./client'], './client.js')
  assert.ok(pkg.files.includes('client.js'))
  assert.equal(pkg.dsh.client.platform, 'web')
})

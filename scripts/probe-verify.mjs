#!/usr/bin/env node
/**
 * 隔离探针验证（针对一个**探针专用** DSH_HOME 的 dsh web 实例；不动真实 profile）：
 *   1. 用启动日志里的 token 换取会话 cookie（token/cookie 不打印、不写入任何证据文件）
 *   2. RPC pluginManager/listPlugins → 确认 compat-doctor 行 active
 *   3. 无 cookie GET /compat-doctor/api?mode=health → 期望 401；未知路径 → 404
 *   4. 带 cookie GET ...?mode=health → 200 插件 JSON
 *   5. 带 cookie GET ...?mode=check&format=full → 跑完整 live 只读体检，拿到报告
 *   6. 检查报告中 live 工具表包含 compat_status/compat_check/compat_report
 * 结果写入 --out 目录（evidence）；不写入 probe home 之外的其他位置。
 *
 * 用法：node scripts/probe-verify.mjs --home I:\agent\.dsh-probe-compat --base http://127.0.0.1:3095 --out docs/probe-evidence
 */
import fs from 'node:fs'
import path from 'node:path'

const argv = process.argv.slice(2)
const arg = (name, def) => { const i = argv.indexOf(`--${name}`); return i >= 0 ? argv[i + 1] : def }
const probeHome = arg('home', 'I:\\agent\\.dsh-probe-compat')
const outDir = arg('out', 'docs/probe-evidence')
const outLog = path.join(probeHome, 'probe-web.out.log')
const logText = fs.readFileSync(outLog, 'utf8')
const m = /http:\/\/(127\.0\.0\.1:\d+)\/\?token=([A-Za-z0-9_\-]+)/u.exec(logText)
if (!m) { console.error('no probe token url in log'); process.exit(2) }
const base = arg('base', `http://${m[1]}`)
const tokenUrl = `http://${m[1]}/?token=${m[2]}`

const summary = { base, at: new Date().toISOString(), checks: {} }

async function login() {
  const res = await fetch(tokenUrl, { redirect: 'manual' })
  const setCookies = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [res.headers.get('set-cookie')].filter(Boolean)
  const cookies = setCookies.map((c) => String(c).split(';')[0]).filter(Boolean)
  summary.checks.login = { status: res.status, gotCookie: cookies.length > 0, location: res.headers.get('location') ? '(present)' : null }
  return cookies.join('; ')
}

function cookieHeader(cookie) { return cookie ? { cookie } : {} }

async function api(cookie, query) {
  const res = await fetch(`${base}/compat-doctor/api${query}`, { headers: cookieHeader(cookie), redirect: 'manual' })
  const text = await res.text()
  const ct = res.headers.get('content-type')
  let json = null
  try { json = JSON.parse(text) } catch { /* not json */ }
  return { status: res.status, contentType: ct, length: text.length, json, text }
}

const cookie = await login()

// 1) RPC rows
const rpcId = `probe-${Date.now()}`
const rpcRes = await fetch(`${base}/api/pluginManager/listPlugins`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', ...cookieHeader(cookie) },
  body: JSON.stringify({ type: 'client-request', rpcId, method: 'pluginManager/listPlugins', payload: { args: {} } }),
})
let rpcBody = null
try { rpcBody = await rpcRes.json() } catch { /* ignore */ }
let rows = null
if (rpcBody) {
  const result = rpcBody.result ?? rpcBody
  // result may be {ok:true,value:[...]} or {value:[...]} or [...]
  rows = Array.isArray(result) ? result : (result?.value ?? result?.result?.value ?? result?.data?.value ?? null)
  if (rows && !Array.isArray(rows) && Array.isArray(rows.entries)) rows = rows.entries
}
summary.checks.rpc = { status: rpcRes.status, rpcIdMatched: rpcBody?.rpcId === rpcId, bodyKeys: rpcBody ? Object.keys(rpcBody) : null, rowsType: Array.isArray(rows) ? `array(${rows.length})` : typeof rows }
if (Array.isArray(rows)) {
  fs.mkdirSync(outDir, { recursive: true })
  fs.writeFileSync(path.join(outDir, 'probe-rows.json'), JSON.stringify(rows, null, 2), 'utf8')
  const ours = rows.filter((r) => r && (r.moduleName === '@local/dsh-plugin-compat-doctor' || r.patchId === 'compat-doctor'))
  summary.checks.ourRows = ours
  summary.checks.rowTotals = { total: rows.length, active: rows.filter((r) => r.fiberPhase === 'active').length }
}

// 2) no-cookie route semantics
const noCookie = await api('', '?mode=health')
summary.checks.noCookie = { status: noCookie.status, expected: 401, pass: noCookie.status === 401 }
const unknown = await fetch(`${base}/__compat_doctor_control_probe__/nope`, { redirect: 'manual' })
summary.checks.unknownPath = { status: unknown.status, expected: 404, pass: unknown.status === 404 }

// 3) with-cookie health
const health = await api(cookie, '?mode=health')
summary.checks.withCookieHealth = { status: health.status, json: health.json }

// 4) with-cookie full live check（这是插件在探针里真正执行只读体检）
const checkRes = await api(cookie, '?mode=check&format=full')
summary.checks.withCookieCheck = { status: checkRes.status, contentType: checkRes.contentType, length: checkRes.length, ok: checkRes.json?.ok === true }
if (checkRes.json?.report) {
  fs.mkdirSync(outDir, { recursive: true })
  fs.writeFileSync(path.join(outDir, 'probe-report.json'), JSON.stringify(checkRes.json.report, null, 2), 'utf8')
  const r = checkRes.json.report
  summary.checks.probeReport = {
    summary: r.summary, runtime: r.runtime.version, source: r.source,
    rows: { total: r.rows.total, enabled: r.rows.enabled, active: r.rows.active },
    tools: { total: r.tools.total, hasStatus: r.tools.names.includes('compat_status'), hasCheck: r.tools.names.includes('compat_check'), hasReport: r.tools.names.includes('compat_report'), missing: r.tools.missing },
    patchCheck: { status: r.patchCheck.status, summary: r.patchCheck.summary },
    clientChecks: { status: r.clientChecks.status, summary: r.clientChecks.summary, entries: r.clientChecks.entries, missing: r.clientChecks.missing, duplicates: r.clientChecks.duplicates },
    routes: { status: r.routes.status, summary: r.routes.summary, routes: (r.routes.routes ?? []).map((x) => ({ path: x.path, status: x.status, pass: x.pass })) },
    blockers: r.blockers.map((b) => `${b.id}: ${b.summary}`),
    warnings: r.warnings.map((b) => `${b.id}: ${b.summary}`),
    skipped: r.skipped.map((b) => `${b.id}: ${b.summary}`),
    unknowns: r.unknowns.map((b) => `${b.id}: ${b.summary}`),
    outputs: r.outputs,
  }
}

// 5) report (already-persisted latest) via route
const reportRes = await api(cookie, '?mode=report&format=markdown')
summary.checks.withCookieReportMarkdown = { status: reportRes.status, contentType: reportRes.contentType, length: reportRes.length, head: reportRes.text.slice(0, 80) }

fs.mkdirSync(outDir, { recursive: true })
fs.writeFileSync(path.join(outDir, 'probe-summary.json'), JSON.stringify(summary, null, 2), 'utf8')
console.log(JSON.stringify(summary, null, 2))

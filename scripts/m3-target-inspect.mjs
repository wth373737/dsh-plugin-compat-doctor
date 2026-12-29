#!/usr/bin/env node
/**
 * M3 靶子只读检查（针对隔离 DSH_HOME 的 0.4 target；不动真实 profile）
 * - 从靶子启动日志解析一次性 token URL 完成内存登录；token/cookie 绝不打印、绝不写入证据。
 * - RPC pluginManager/listPlugins → 全量 rows 保存 + 分类摘要（active / disabled / 其它 fiberPhase）。
 * - 尝试 RPC cordisInspect/query 做版本自证（Runtime.getVersion=0.4.0-rc.1）；同时输出 0.4 CLI 启动日志自证。
 * 用法：node scripts/m3-target-inspect.mjs --home I:\agent\.dsh-probes\compat-0.4.0-rc.1 --out docs/m3-target-0.4.0-rc.1
 */
import fs from 'node:fs'
import path from 'node:path'

const argv = process.argv.slice(2)
const arg = (name, def) => { const i = argv.indexOf(`--${name}`); return i >= 0 ? argv[i + 1] : def }
const home = arg('home', 'I:/agent/.dsh-probes/compat-0.4.0-rc.1')
const outDir = arg('out', 'docs/m3-target-0.4.0-rc.1')
const logPath = arg('log', path.join(home, 'work', 'web.stdout.log'))
const logText = fs.readFileSync(logPath, 'utf8')
const m = /http:\/\/(127\.0\.0\.1:(\d+))\/\?token=([A-Za-z0-9_\-]+)/u.exec(logText)
if (!m) { console.error('no token URL found in target log'); process.exit(2) }
const base = arg('base', `http://${m[1]}`)
const targetPort = Number(m[2])
const tokenUrl = `http://${m[1]}/?token=${m[3]}`

const summary = { at: new Date().toISOString(), targetPort, rpc: {}, checks: {} }

async function login() {
  const res = await fetch(tokenUrl, { redirect: 'manual' })
  const setCookies = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [res.headers.get('set-cookie')].filter(Boolean)
  const cookies = setCookies.map((c) => String(c).split(';')[0]).filter(Boolean)
  summary.checks.login = { status: res.status, gotCookie: cookies.length > 0 }
  return cookies.join('; ')
}

async function rpc(cookie, method, args = {}, id = `m3-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`) {
  const res = await fetch(`${base}/api/${method}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
    body: JSON.stringify({ type: 'client-request', rpcId: id, method, payload: { args } }),
  })
  const text = await res.text()
  let json = null
  try { json = JSON.parse(text) } catch { /* ignore */ }
  return { status: res.status, json, textLength: text.length }
}

function unwrap(r) {
  const b = r?.json
  if (!b) return { ok: false, error: 'no json', rawKeys: [] }
  if (b.error) return { ok: false, error: b.error, rawKeys: Object.keys(b) }
  const result = b.result ?? b
  if (result?.ok === false) return { ok: false, error: result.error ?? result.message ?? result, rawKeys: Object.keys(b) }
  const value = result?.value ?? result?.result?.value ?? result?.data?.value ?? result
  return { ok: true, value, rawKeys: Object.keys(b), rpcIdMatched: b.rpcId === undefined ? null : true, top: result }
}

const cookie = await login()

// 1) pluginManager/listPlugins
const listRes = await rpc(cookie, 'pluginManager/listPlugins', {})
summary.rpc.listPlugins = { status: listRes.status, bodyKeys: listRes.json ? Object.keys(listRes.json) : null, bytes: listRes.textLength }
let rows = []
const uw = unwrap(listRes)
if (uw.ok) {
  const v = uw.value
  rows = Array.isArray(v) ? v : (Array.isArray(v?.entries) ? v.entries : [])
}
summary.rpc.listPlugins.rows = rows.length
fs.mkdirSync(outDir, { recursive: true })
if (rows.length > 0) fs.writeFileSync(path.join(outDir, 'listPlugins.full.json'), JSON.stringify(rows, null, 2) + '\n', 'utf8')
// 也保存 listPlugins 未解包响应（不含 cookie/token；rpc body 只有 rows）
if (listRes.json) fs.writeFileSync(path.join(outDir, 'listPlugins.response.json'), JSON.stringify(listRes.json, null, 2) + '\n', 'utf8')

// 2) version self proof: real-page boot release（带 cookie 获取真实首页 HTML；只读、不落 cookie/token）
summary.versionSelfProof = { candidates: [] }
try {
  const page = await fetch(`${base}/`, { headers: { cookie }, redirect: 'manual' })
  const html = await page.text()
  const bootIdx = html.indexOf('__DSH_BOOT__')
  const chunk = bootIdx >= 0 ? html.slice(bootIdx, bootIdx + 800).replace(/\\"/gu, '"') : ''
  const rel = /"release"\s*:\s*\{\s*"version"\s*:\s*"([^"]+)"(?:\s*,\s*"commit"\s*:\s*"([^"]+)")?/u.exec(chunk)
  summary.versionSelfProof.pageBoot = { status: page.status, htmlBytes: html.length, title: (/<title>([^<]*)<\/title>/u.exec(html) ?? [])[1] ?? null, release: rel ? { version: rel[1], commit: rel[2] ?? null } : null }
  if (rel && rel[1] === '0.4.0-rc.1') { summary.versionSelfProof.releaseVersion = rel[1]; summary.versionSelfProof.releaseCommit = rel[2] ?? null }
} catch (error) { summary.versionSelfProof.pageBoot = { error: String(error?.message ?? error) } }
for (const method of ['cordisInspect/query', 'cordis-inspect/query', 'inspect/query']) {
  try {
    const r = await rpc(cookie, method, { platform: 'host', provider: 'Runtime', method: 'getVersion' })
    const u = unwrap(r)
    const rec = { method, status: r.status, ok: u.ok, result: u.ok ? u.value : undefined, error: u.ok ? undefined : (typeof u.error === 'string' ? u.error.slice(0, 300) : undefined), rawKeys: u.rawKeys }
    summary.versionSelfProof.candidates.push(rec)
    if (u.ok && (String(u.value) === '0.4.0-rc.1' || JSON.stringify(u.value).includes('0.4.0-rc.1'))) { summary.versionSelfProof.method = method; summary.versionSelfProof.version = typeof u.value === 'string' ? u.value : u.value?.version ?? u.value; summary.versionSelfProof.runtimeGetVersion = '0.4.0-rc.1'; break }
  } catch (error) { summary.versionSelfProof.candidates.push({ method, error: String(error?.message ?? error) }) }
}

// 3) summarize rows
const byPhase = {}; const byEnabled = {}
for (const r of rows) {
  byPhase[String(r.fiberPhase)] = (byPhase[String(r.fiberPhase)] ?? 0) + 1
  byEnabled[String(r.enabled)] = (byEnabled[String(r.enabled)] ?? 0) + 1
}
summary.rows = { total: rows.length, byPhase, byEnabled }
const normalize = (r) => ({ entryId: r.entryId, moduleName: r.moduleName, enabled: r.enabled, fiberPhase: r.fiberPhase, patchId: r.patchId, readOnlyReason: r.readOnlyReason ?? null })
const notActive = rows.filter((r) => r.fiberPhase !== 'active').map(normalize)
const missingPhase = rows.filter((r) => r.fiberPhase === undefined || r.fiberPhase === null).map(normalize)
fs.writeFileSync(path.join(outDir, 'listPlugins.nonActive.json'), JSON.stringify(notActive, null, 2) + '\n', 'utf8')
summary.nonActive = notActive
summary.missingPhase = missingPhase
if (rows.length > 0) summary.rowKeys = Object.keys(rows[0])

// 4) startup log incompatibility/skip lines (redact token and cookie just in case)
const logLines = logText.split(/\r?\n/u)
const skippedLines = logLines.filter((l) => /skipping profile bundle|is incompatible with dsh|incompatible with/i.test(l)).map((l) => l.replace(/token=[^&\s]+/gu, 'token=<redacted>').slice(0, 500))
summary.skippedEvidence = skippedLines
fs.writeFileSync(path.join(outDir, 'startup-skip-lines.json'), JSON.stringify({ note: '从靶子日志提取的版本门/skip 行（token 已清洗）；原始完整日志保留在探针 home/work 供审计', lines: skippedLines }, null, 2) + '\n', 'utf8')

fs.writeFileSync(path.join(outDir, 'inspect-summary.json'), JSON.stringify(summary, null, 2) + '\n', 'utf8')
const out = { ...summary, skippedEvidenceCount: skippedLines.length }
console.log(JSON.stringify(out, null, 2))

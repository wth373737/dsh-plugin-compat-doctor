#!/usr/bin/env node
/**
 * 从本会话日志中抽取「真实运行 profile 的只读观测」→ snapshot.json。
 *
 * 为什么这样做：真实 desktop profile 不能改，桌面 host 的 HTTP API 没有可直接用的 token。
 * 但当前 agent 会话本身就是真实运行 profile 的客户端：它用只读工具
 * plugin_manager(list_plugins) / cordis_inspect(Runtime.getVersion / Config.listConfigs / Tool.listTools)
 * 取到 live 状态。本脚本只从“我自己的会话日志”里把这些 tool/result 原样抽出来，
 * 不读取任何其他会话、不读取凭据、不发起任何请求。
 *
 * 用法：node scripts/extract-snapshot-from-session.mjs --log <session.v4.jsonl.zstd> --out <snapshot.json>
 */
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'

const args = process.argv.slice(2)
function arg(name) { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : undefined }
let logPath = arg('log')
const outPath = arg('out')

if (!logPath) {
  const home = process.env.DSH_HOME ?? 'I:/agent/.dsh'
  const sid = process.env.DSH_SESSION_ID
  if (sid) {
    const sessionsRoot = path.join(home, 'sessions')
    const stack = [sessionsRoot]
    while (stack.length) {
      const dir = stack.pop()
      let entries = []
      try { entries = fs.readdirSync(dir, { withFileTypes: true }) } catch { continue }
      for (const e of entries) {
        const full = path.join(dir, e.name)
        if (e.isDirectory()) {
          if (e.name === sid) { logPath = path.join(full, 'session.v4.jsonl.zstd'); break }
          stack.push(full)
        }
      }
      if (logPath) break
    }
  }
}
if (!logPath || !fs.existsSync(logPath)) { console.error('session log not found'); process.exit(2) }
if (!outPath) { console.error('--out required'); process.exit(2) }

const buf = zlib.zstdDecompressSync(fs.readFileSync(logPath))
const lines = buf.toString('utf8').split('\n').filter(Boolean)
const calls = new Map()
const events = []
for (const line of lines) { try { events.push(JSON.parse(line)) } catch { /* skip */ } }
for (const ev of events) if (ev.type === 'tool/call') calls.set(ev.data.callId, { seq: ev.seq, name: ev.data.name, args: ev.data.arguments })

const rows = new Map()
const configs = new Map()
let runtimeVersion = null
let runtimeSource = null
let tools = null
let toolsSource = null
let rowsTotal = null
let configsTotal = null
let configsComplete = false
const rowCalls = []
const configCalls = []

function parseResultText(text) {
  if (typeof text !== 'string') return null
  let t = text.trim()
  try { return JSON.parse(t) } catch { /* maybe with spill note */ }
  const m = /stored at:\s*(.+?\.txt)/u.exec(t)
  if (m) {
    try { return JSON.parse(fs.readFileSync(m[1].trim(), 'utf8')) } catch { return null }
  }
  return null
}

for (const ev of events) {
  if (ev.type !== 'tool/result') continue
  const msg = ev.data?.message
  if (!msg) continue
  const callId = msg.toolCallId ?? msg.source?.callId
  const call = calls.get(callId)
  if (!call) continue
  let text = ''
  if (Array.isArray(msg.content)) for (const c of msg.content) if (c?.type === 'text') text += c.text ?? ''
  if (call.name === 'plugin_manager') {
    let a; try { a = JSON.parse(call.args) } catch { continue }
    if (a.action !== 'list_plugins') continue
    const data = parseResultText(text)
    if (!data || !Array.isArray(data.entries)) { rowCalls.push({ offset: a.offset ?? 0, error: 'unparsable' }); continue }
    for (const e of data.entries) rows.set(e.entryId, e)
    rowsTotal = data.total ?? rowsTotal
    rowCalls.push({ offset: a.offset ?? 0, limit: a.limit ?? null, got: data.entries.length, total: data.total, nextOffset: data.nextOffset ?? null })
    continue
  }
  if (call.name === 'cordis_inspect') {
    let a; try { a = JSON.parse(call.args) } catch { continue }
    const q = a.query
    if (!q) continue
    const data = parseResultText(text)
    if (!data) continue
    if (q.provider === 'Runtime' && q.method === 'getVersion') {
      if (data.data?.version) { runtimeVersion = data.data.version; runtimeSource = 'cordis_inspect Runtime.getVersion（经只读 agent 工具调用）' }
    }
    if (q.provider === 'Config' && q.method === 'listConfigs' && q.input?.entry === undefined) {
      const d = data.data ?? data
      if (Array.isArray(d.entries)) {
        for (const e of d.entries) configs.set(e.id, e)
        configsTotal = d.total ?? configsTotal
        configCalls.push({ offset: q.input?.offset ?? 0, limit: q.input?.limit ?? null, got: d.entries.length, total: d.total, nextOffset: d.nextOffset ?? null })
        if (d.nextOffset === null || d.nextOffset === undefined) configsComplete = true
      }
    }
    if (q.provider === 'Tool' && q.method === 'listTools') {
      const d = data.data ?? data
      if (Array.isArray(d.tools)) {
        tools = d.tools.map((t) => t?.name).filter(Boolean)
        toolsSource = 'cordis_inspect Tool.listTools（当前 agent 可见工具表）'
      }
    }
  }
}

configsComplete = configsComplete && configsTotal !== null && configs.size >= configsTotal
const snapshot = {
  schemaVersion: 1,
  mode: 'real-profile-snapshot',
  collectedAt: new Date().toISOString(),
  source: '当前运行中的 desktop profile，经本会话的只读 agent 工具（plugin_manager / cordis_inspect）取得；从会话日志原样抽取',
  extractedFrom: { log: logPath, sessionId: process.env.DSH_SESSION_ID ?? null, script: 'scripts/extract-snapshot-from-session.mjs' },
  webUrl: process.env.DSH_WEB_URL ?? null,
  runtimeVersion, runtimeSource,
  rows: [...rows.values()], rowsSource: `plugin_manager list_plugins（${rowCalls.length} 页，共 ${rows.size} 行/total ${rowsTotal}）`,
  rowsTotal, rowCalls,
  configs: [...configs.values()], configsComplete, configsSource: `cordis_inspect host Config.listConfigs（${configCalls.length} 页，共 ${configs.size} 条/total ${configsTotal}）`,
  configsTotal, configCalls,
  tools: tools ?? null, toolsSource,
  clientGraph: null,
  clientGraphSource: null,
  agentPresets: null,
  notes: [
    'rows: 真实 live 行状态（enabled/fiberPhase/patchId/readOnlyReason）',
    'configs: 真实 live Config 目录（id/patchId/name/status），用于 patch id linter 与候选搜索',
    'tools: 当前 agent 可见工具名（用于 B4 工具面检查）',
    'clientGraph: 未采集（插件内 live 模式才有 clientModules.graph 服务）；clientChecks 在快照模式为 unknown，据实标注',
  ],
}
if (!outPath) { console.error('--out required'); process.exit(2) }
fs.mkdirSync(path.dirname(outPath), { recursive: true })
fs.writeFileSync(outPath, JSON.stringify(snapshot, null, 2), 'utf8')
console.log(JSON.stringify({ ok: true, out: outPath, rows: rows.size, rowsTotal, configs: configs.size, configsTotal, configsComplete, tools: tools ? tools.length : null, runtimeVersion, rowCalls, configCalls }, null, 2))

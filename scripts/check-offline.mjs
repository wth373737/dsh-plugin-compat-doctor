#!/usr/bin/env node
/**
 * 离线只读体检：不依赖 DSH 进程内 ctx。读取真实 profile 文件 + 可选 live 快照（JSON）。
 *
 * 用法（需用带 asar 支持的 Node：Electron-as-Node，或运行时自带的 node + 可访问的 installDir）：
 *   node scripts/check-offline.mjs [--snapshot <snapshot.json>] [--online] [--no-persist]
 *                                  [--no-route-probe] [--base-url http://127.0.0.1:54990]
 *                                  [--data-dir <dir>] [--print-md] [--trigger offline]
 *
 * 环境变量：DSH_HOME / DSH_PROFILE_DIR / DSH_INSTALL_DIR / DSH_WEB_URL（沿用当前会话）。
 * 写入：仅供报告落到 $DSH_HOME/dsh-plugin-compat-doctor/（可用 --data-dir 或 --no-persist 控制）。
 */
import fs from 'node:fs'
import path from 'node:path'
import { runDoctor } from '../lib/run.js'
import { renderMarkdown } from '../lib/report.js'
import { persistReport, readHistory } from '../lib/store.js'

function parseArgs(argv) {
  const out = { _: [] }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--online') out.online = true
    else if (a === '--no-persist') out.noPersist = true
    else if (a === '--no-route-probe') out.noRouteProbe = true
    else if (a === '--print-md') out.printMd = true
    else if (a === '--snapshot') out.snapshot = argv[++i]
    else if (a === '--base-url') out.baseUrl = argv[++i]
    else if (a === '--data-dir') out.dataDir = argv[++i]
    else if (a === '--trigger') out.trigger = argv[++i]
    else out._.push(a)
  }
  return out
}

const args = parseArgs(process.argv.slice(2))
if (!process.env.DSH_INSTALL_DIR && process.env.ELECTRON_RUN_AS_NODE !== '1' && !args.snapshot) {
  // 允许继续；collectEnvironment 会把缺运行时目录写进 readErrors
}
let snapshot = null
if (args.snapshot) snapshot = JSON.parse(fs.readFileSync(args.snapshot, 'utf8'))

const envOverrides = {}
if (args.dataDir) envOverrides.dataDir = args.dataDir

const startedAt = Date.now()
const { report, env } = await runDoctor({
  ctx: null,
  envOverrides,
  snapshot,
  options: {
    online: args.online === true,
    probeRoutes: args.noRouteProbe === true ? false : undefined,
    probeBaseUrl: args.baseUrl,
  },
  trigger: args.trigger ?? (args.snapshot ? 'offline:real-profile-snapshot' : 'offline:files-only'),
})
const markdown = renderMarkdown(report)
let outputs = null
if (args.noPersist !== true) {
  try { outputs = persistReport({ dataDir: args.dataDir ?? env.dataDir, report, markdown }) } catch (error) { outputs = { persisted: false, error: String(error?.message ?? error) } }
  report.outputs = outputs
} else {
  outputs = { persisted: false, reason: '--no-persist' }
}

const summary = {
  ok: true,
  readOnly: true,
  status: report.summary.status,
  counts: report.summary.counts,
  runtime: report.runtime.version,
  source: report.source,
  collectedAt: report.collectedAt,
  durationMs: report.durationMs,
  blockers: report.blockers.map((b) => `${b.id}: ${b.summary}`),
  warnings: report.warnings.map((w) => `${w.id}: ${w.summary}`),
  unknowns: report.unknowns.map((u) => `${u.id}: ${u.summary}`),
  skipped: report.skipped.map((s) => `${s.id}: ${s.summary}`),
  needsRestart: report.needsRestart,
  outputs,
  readErrors: report.readErrors,
  filesSummary: report.filesSummary,
}
console.log(JSON.stringify(summary, null, 2))
if (args.printMd) console.log('\n---MARKDOWN---\n' + markdown)

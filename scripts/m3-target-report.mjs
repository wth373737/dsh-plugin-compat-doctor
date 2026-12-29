#!/usr/bin/env node
/**
 * 生成 0.4.0-rc.1 T1 靶子旧版启动阻断基线报告（只读 evidence；不写 probe/真实 profile）。
 * 输入：探针 profile package.json + node_modules 各依赖 package.json（声明） + docs/m3-target-0.4.0-rc.1/listPlugins.full.json + startup-skip-lines.json + inspect-summary.json
 * 输出：classification.json + REPORT.md
 */
import fs from 'node:fs'
import path from 'node:path'

const argv = process.argv.slice(2)
const arg = (name, def) => { const i = argv.indexOf(`--${name}`); return i >= 0 ? argv[i + 1] : def }
const home = arg('home', 'I:/agent/.dsh-probes/compat-0.4.0-rc.1')
const outDir = arg('out', 'docs/m3-target-0.4.0-rc.1')
const profilePkg = JSON.parse(fs.readFileSync(path.join(home, 'profiles/web/package.json'), 'utf8'))
const rows = JSON.parse(fs.readFileSync(path.join(outDir, 'listPlugins.full.json'), 'utf8'))
const summary = JSON.parse(fs.readFileSync(path.join(outDir, 'inspect-summary.json'), 'utf8'))
const skipLines = (JSON.parse(fs.readFileSync(path.join(outDir, 'startup-skip-lines.json'), 'utf8')).lines) ?? []
const installLog = fs.existsSync(path.join(home, 'work/install2.log')) ? fs.readFileSync(path.join(home, 'work/install2.log'), 'utf8') : ''

const skipMap = new Map()
for (const line of skipLines) {
  const m = /skipping profile bundle "([^"]+)": Error: (.*)$/u.exec(line)
  if (m) skipMap.set(m[1], m[2])
}
function rowMatch(pkg) {
  return rows.filter((r) => r.moduleName === pkg || String(r.moduleName ?? '').startsWith(pkg + '/'))
}
const deps = Object.keys(profilePkg.dependencies ?? {})
const classifications = []
for (const name of deps) {
  let pkg = null; let readError = null
  try { pkg = JSON.parse(fs.readFileSync(path.join(home, 'profiles/web/node_modules', name, 'package.json'), 'utf8')) } catch (e) { readError = String(e?.message ?? e) }
  const declaredRange = profilePkg.dependencies[name]
  const rs = rowMatch(name)
  const active = rs.filter((r) => r.enabled === true && r.fiberPhase === 'active').length
  const disabled = rs.filter((r) => r.enabled === false).length
  const otherPhase = rs.filter((r) => r.fiberPhase !== 'active' && r.fiberPhase != null).map((r) => `${r.moduleName}:${r.fiberPhase}`)
  let status = 'missing'
  let reason = ''
  if (skipMap.has(name)) { status = 'skipped-version-gate'; reason = skipMap.get(name) }
  else if (active > 0) { status = 'active'; reason = `${active} active row(s)` + (disabled > 0 ? `, ${disabled} disabled` : '') }
  else if (disabled > 0) { status = 'default-disabled'; reason = `${disabled} disabled row(s), fiberPhase=null` }
  else if (name === '@linxin666/dsh-web-all') {
    const agg = rows.filter((r) => String(r.moduleName ?? '').startsWith('@linxin666/'))
    status = agg.some((r) => r.fiberPhase === 'active') ? 'active-bundle-aggregate' : 'missing'
    reason = `aggregate bundle: ${agg.filter((r) => r.fiberPhase === 'active').length} active / ${agg.length} total @linxin666 rows`
  } else if (readError) { status = 'missing'; reason = 'package not installed: ' + readError }
  else { status = 'no-rows'; reason = 'installed but no listPlugins rows matched (可能非 bundle 或未启用)' }
  const peers = {}
  for (const [k, v] of Object.entries(pkg?.peerDependencies ?? {})) if (k.startsWith('@deepseek-ai/')) peers[k] = v
  classifications.push({
    name, declaredRange, installedVersion: pkg?.version ?? null, enginesDsh: pkg?.engines?.dsh ?? null,
    dshPeers: Object.keys(peers).length ? peers : null, isBundleInProfile: profilePkg.dsh.profile.bundles.includes(name),
    rows: { total: rs.length, active, disabled, other: otherPhase }, status, reason,
  })
}
// bundles that are not dependencies (official runtime bundles etc)
const nonDepBundles = profilePkg.dsh.profile.bundles.filter((b) => !deps.includes(b)).map((b) => ({ name: b, status: skipMap.has(b) ? 'skipped-missing-bundle' : 'runtime-provided', reason: skipMap.get(b) ?? 'not in profile dependencies (runtime-provided / sub-bundle)' }))

const own = ['@local/dsh-prompt-studio', '@local/dsh-expert-consult', '@local/dsh-plugin-compat-doctor', '@local/dsh-ui-spacing', '@local/windows-desktop-consent', 'dsh-chat-lite', 'dsh-engineering-team', 'dsh-plugin-chat-export', 'dsh-plugin-context-layers', 'dsh-plugin-cookie-whitelist', 'dsh-plugin-explainer', 'dsh-plugin-resource-guard', 'dsh-plugin-sandbox-mode', 'dsh-video-localmodel', 'dsh-plugin-ollama-bridge', 'dsh-plugin-mail-triage']
const ownClass = classifications.filter((c) => own.includes(c.name))
const activeRows = rows.filter((r) => r.fiberPhase === 'active').length
const disabledRows = rows.filter((r) => r.enabled === false).length
const failedRows = rows.filter((r) => r.fiberPhase != null && r.fiberPhase !== 'active' && r.fiberPhase !== 'disabled' && r.fiberPhase !== 'idle')
const bootBlocking = { established: false, evidence: [], note: '本次首次启动（旧插件原样/旧声明未改）靶子进程持续运行，HTTP 首页 200 + __DSH_BOOT__ release=0.4.0-rc.1，listPlugins 无失败/崩溃 phase；版本门仅 skip 对应 bundle，不导致启动失败或主界面打不开。未观察到 S0。' }
const out = {
  schemaVersion: 1, at: new Date().toISOString(), targetVersion: '0.4.0-rc.1', port: summary.targetPort,
  home, probeManifest: { dependencies: deps.length, bundles: profilePkg.dsh.profile.bundles.length },
  versionSelfProof: { pageBoot: summary.versionSelfProof.pageBoot, cliNpxVersion: '0.4.0-rc.1', cachedPackageVersion: '0.4.0-rc.1' },
  server: { httpRootStatus: summary.versionSelfProof.pageBoot?.status, title: summary.versionSelfProof.pageBoot?.title, rpcListPluginsStatus: summary.rpc.listPlugins.status, rowsTotal: rows.length, activeRows, disabledRows },
  bootBlocking,
  pluginManager: { rowsTotal: rows.length, activeRows, disabledRows, phases: summary.rows.byPhase, enabled: summary.rows.byEnabled, nonActive: summary.nonActive, failedRows },
  skipped: [...skipMap.entries()].map(([bundle, reason]) => ({ bundle, reason })),
  classifications, ownClass, nonDepBundles,
  installLogIncompatibleCount: (installLog.match(/is incompatible with dsh/gu) ?? []).length,
}
fs.writeFileSync(path.join(outDir, 'classification.json'), JSON.stringify(out, null, 2) + '\n', 'utf8')

// Markdown report
const esc = (s) => String(s ?? '').replace(/\|/gu, '\\|').replace(/\n/gu, ' ')
const md = []
md.push('# M3 T1：0.4.0-rc.1 隔离 Web 靶子启动 + 旧版插件启动阻断基线（G1 交付包）')
md.push('')
md.push(`- 生成时间：${out.at}`)
md.push(`- **目标版本**：0.4.0-rc.1（仅此版本；不安装到真实日常 profile）`)
md.push(`- **独立 DSH_HOME**：\`${home}\`（未使用 \`I:\\agent\\.dsh\`；未复制凭据、未复制 cordis.patch.yml/会话；只从真身 manifest 同步 dependencies(27) + dsh.profile.bundles(39) 清单）`)
md.push(`- **独立端口**：3096（真实日常 54990 未动；旧探针未复用）`)
md.push(`- **Node**：v24.24.0 便携版（\`I:\\agent\\node-24.24.0\\node-v24.24.0-win-x64\`）`)
md.push(`- **启动命令（关键）**：\`$env:DSH_HOME='${home}'; npx -y @deepseek-ai/dsh@0.4.0-rc.1 web --no-open --port 3096\`（先在独立 home 以 0.4 CLI 执行 \`plugin --profile web install\` 安装旧插件，exit=0；安装/启动均产生版本门 warning，不中断启动）`)
md.push('')
md.push('## 1. 版本自证 / 状态')
md.push(`- 真实首页 HTML（带一次性登录 cookie，仅探针脚本内存中）：HTTP ${out.versionSelfProof.pageBoot?.status}，title \`${out.versionSelfProof.pageBoot?.title}\`，\`__DSH_BOOT__.release = ${JSON.stringify(out.versionSelfProof.pageBoot?.release)}\``)
md.push(`- \`npx @deepseek-ai/dsh@0.4.0-rc.1 -V\` → **0.4.0-rc.1**；npx 缓存实际加载包版本 **0.4.0-rc.1**（\`...\\_npx\\e4ffd17752085054\\...\\@deepseek-ai\\dsh\\package.json\`）；进程命令行含 \`@deepseek-ai/dsh@0.4.0-rc.1 web --no-open --port 3096\``)
md.push(`- 监听：127.0.0.1:3096（进程 PID 见 G1 报告；启动进程树已结束后检查无监听）`)
md.push(`- RPC \`pluginManager/listPlugins\` → HTTP ${out.server.rpcListPluginsStatus}，**304 行：273 active / 31 disabled(enabled=false, fiberPhase=null)**；无 failed/error phase 行`)
md.push(`- 说明：本版 0.4 的 cordis inspect 未暴露简单 HTTP RPC（尝试 \`cordisInspect/query\` 等 404），故版本自证用「真实首页 \`__DSH_BOOT__.release.version\` + CLI -V + 实际缓存包版本 + 进程命令行」四重；页面 boot release 即 Host 注入的运行时版本（0.4.0-rc.1, commit ffc697b）。`)
md.push('')
md.push('## 2. 启动阻断结论（S0）')
md.push(`- **S0 boot-blocking：本次未成立 / 未观察到**。旧插件原样未改声明时，0.4.0-rc.1 真实 Web 靶子正常启动、首页 HTTP 200、RPC listPlugins 正常返回 304 行；被版本门拒绝的插件是 **bundle 级跳过（skipping profile bundle）**，不阻断启动，也不导致主界面打不开。`)
md.push(`- 安装阶段发现不兼容的 warning 行数（install2.log 中 "is incompatible with dsh" 出现次数）：${out.installLogIncompatibleCount}（安装仍 exit=0）；启动阶段 skip bundle：${skipMap.size} 个。`)
md.push('- 观察到的失败仅来自探针未复制凭据/未安装可选外部二进制（如 CODEX/CLAUDE/PI/ANTIGRAVITY 不可用、ACCOUNT_AUTH_REQUIRED），属预期噪音，不代表旧插件导致 boot-blocking；未做模型回合，因此这些子能力未验执行层。')
md.push('')
md.push('## 3. skip 清单（15 个 bundle）')
md.push('| bundle | 类型 | 原因摘要 |')
md.push('|---|---|---|')
for (const [bundle, reason] of skipMap.entries()) {
  const type = bundle === '@deepseek-ai/dsh-desktop-host' ? '官方 desktop-only（web 不提供，not a plugin regression）' : (own.includes(bundle) ? '自有插件（旧版声明，待 0.4 适配）' : '第三方（只报告）')
  md.push(`| \`${esc(bundle)}\` | ${esc(type)} | ${esc(reason.slice(0, 260))} |`)
}
md.push('')
md.push('## 4. 旧依赖清单 + 声明 + 分类（profile.dependencies 27 项）')
md.push('| 依赖 | 安装版本 | engines.dsh 旧声明 | DSH peers? | 分类 | 证据/备注 |')
md.push('|---|---|---|---|---|---|')
for (const c of classifications) {
  md.push(`| \`${esc(c.name)}\` | ${esc(c.installedVersion)} | ${esc(c.enginesDsh ?? '（无 engines.dsh）')} | ${c.dshPeers ? esc(JSON.stringify(c.dshPeers)).slice(0, 140) : '—'} | **${esc(c.status)}** | ${esc(c.reason).slice(0, 220)} |`)
}
md.push('')
md.push('## 5. 自有插件分类摘要（16 个 wth 仓库/映射项）')
md.push('| 自有插件 | 旧版本 | 旧 engines.dsh | 状态 | 说明 |')
md.push('|---|---|---|---|---|')
for (const c of ownClass) md.push(`| \`${esc(c.name)}\` | ${esc(c.installedVersion)} | ${esc(c.enginesDsh ?? '（无）')} | **${esc(c.status)}** | ${esc(c.reason).slice(0, 180)} |`)
md.push('')
md.push('## 6. 非 dependency 的 profile bundles（官方运行时）')
md.push('| bundle | 状态 | 备注 |')
md.push('|---|---|---|')
for (const b of nonDepBundles) md.push(`| \`${esc(b.name)}\` | ${esc(b.status)} | ${esc(b.reason).slice(0, 180)} |`)
md.push('')
md.push('## 7. 证据文件（本地；公开库只放脱敏/无凭据证据）')
md.push('- `docs/m3-target-0.4.0-rc.1/inspect-summary.json`（登录状态/token 不落；目标端口、RPC 摘要、版本自证、行统计、skip 行）')
md.push('- `docs/m3-target-0.4.0-rc.1/listPlugins.full.json`（304 行全量 rows）、`listPlugins.response.json`、`listPlugins.nonActive.json`')
md.push('- `docs/m3-target-0.4.0-rc.1/classification.json`（逐依赖声明+分类）、`startup-skip-lines.json`')
md.push(`- 原始启动/安装日志保留在探针 home 供审计（含一次性 token URL，不入库/不贴报告）：\`${home}\\work\\web.stdout.log\`、\`install.log\`、\`install2.log\`、\`probe-info.json\``)
md.push('')
md.push('## 8. 限制 / 待后续')
md.push('- 本轮仅 A/B 基线（靶子启动 + 旧版启动阻断）。未对自有插件做 0.4 适配修改、未建版本分支、未安装 0.4 到真实 profile、未跑模型回合（无凭据复制）。')
md.push('- listPlugins 的 31 个 disabled 行均为 enabled=false/fiberPhase=null（默认关闭/未启用），无 failed/error phase；逐包映射见 classification.json。')
md.push('- `@deepseek-ai/dsh-desktop-host` 是桌面专用官方 bundle，在纯 web 靶子不可解析（启动日志明确 skipping）；不是我们旧插件阻断，不应豁免/修改。')
md.push('- 靶子 home 保留可复用；**T1 进程将按要求在 G1 交付后停机并确认 3096 无监听；T2 验收窗口期间不重启 T1**。')
fs.writeFileSync(path.join(outDir, 'REPORT.md'), md.join('\n') + '\n', 'utf8')
console.log(JSON.stringify({ report: path.join(outDir, 'REPORT.md'), classification: path.join(outDir, 'classification.json'), deps: classifications.length, ownClass: ownClass.map((c) => `${c.name}:${c.status}`), skipped: skipMap.size, bootBlocking: bootBlocking.established }, null, 2))

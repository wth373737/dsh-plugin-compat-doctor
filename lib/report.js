/**
 * 报告装配：把采集结果喂给各纯函数检查，产出结构化 JSON 报告（D1）与中文 Markdown（D2）。
 * 只读、无副作用；不包含任何凭据内容（本插件从不读取凭据文件）。
 */
import { makeCheck, worstStatus, tally, overallStatus } from './check.js'
import { checkDeclarations, evaluateDeclaration, sourceKind } from './checks/declarations.js'
import { checkCorePins, checkProfileCopies, checkOverrides, checkBundleDeps, checkLock, checkExemptions } from './checks/versions.js'
import { lintPatch, lintPresetRefs } from './checks/patch-lint.js'
import { checkPresetDrift } from './checks/preset-drift.js'
import { checkClient } from './checks/client.js'
import { checkTools, checkHeavyGuard, checkInstructionTools, namesFromTools } from './checks/tools.js'
import { checkRoutes, checkAuthDocClaims } from './checks/routes.js'
import { checkStorage, checkReadiness, TARGET_VERSION } from './checks/readiness.js'

export const TOOL_VERSION = '0.1.0'

function rowStats(rows) {
  const list = Array.isArray(rows) ? rows : []
  const enabled = list.filter((r) => r.enabled === true)
  const active = enabled.filter((r) => r.fiberPhase === 'active')
  const notActive = enabled.filter((r) => r.fiberPhase !== 'active')
  const disabled = list.filter((r) => r.enabled !== true)
  const byPhase = {}
  for (const r of list) { const k = r.fiberPhase ?? 'null'; byPhase[k] = (byPhase[k] ?? 0) + 1 }
  return { total: list.length, enabled: enabled.length, active: active.length, disabled: disabled.length, enabledNotActive: notActive.length, byPhase, green: active.length, activeRate: enabled.length ? Math.round((active.length / enabled.length) * 1000) / 1000 : null, notActiveItems: notActive }
}

function buildBundles(manifest, installed) {
  const bundles = Array.isArray(manifest?.dsh?.profile?.bundles) ? manifest.dsh.profile.bundles : []
  const deps = manifest?.dependencies && typeof manifest.dependencies === 'object' ? manifest.dependencies : {}
  const byName = new Map(installed.map((p) => [p.name, p]))
  const out = []
  bundles.forEach((name, i) => {
    const p = byName.get(name)
    const spec = Object.prototype.hasOwnProperty.call(deps, name) ? deps[name] : null
    out.push({
      order: i + 1, name, selected: true,
      version: p?.manifest?.version ?? null,
      sourceKind: spec === null ? (p?.sourceKind ?? 'install-provided') : sourceKind(spec),
      spec,
      installed: p !== undefined,
    })
  })
  for (const [name, spec] of Object.entries(deps)) {
    if (bundles.includes(name)) continue
    const p = byName.get(name)
    out.push({ order: null, name, selected: false, version: p?.manifest?.version ?? null, sourceKind: sourceKind(spec), spec, installed: p !== undefined })
  }
  return out
}

function updateCandidates(registry) {
  const results = registry?.results ?? []
  const updates = results.filter((r) => r.status === 'ok' && r.updateAvailable === true)
  const latestRejected = results.filter((r) => r.status === 'ok' && r.latestAcceptsRuntime === false)
  const errors = results.filter((r) => r.status !== 'ok')
  return { results, updates, latestRejected, errors }
}

export function buildReport(input) {
  const { env = {}, runtime = {}, files = {}, live = {}, routesProbe = null, registry = null, meta = {} } = input
  const collectedAt = meta.collectedAt ?? new Date().toISOString()
  const runtimeVersion = runtime.version ?? null
  const checks = []
  const readErrors = files.readErrors ?? []

  /* ---------- A1 runtime ---------- */
  checks.push(makeCheck('A1.runtime', '运行时事实（版本 / Node / 路径 / 进程）',
    runtimeVersion ? (env.profileDir ? 'pass' : 'unknown') : 'unknown',
    runtimeVersion
      ? (env.profileDir
        ? `DSH 运行时 ${runtimeVersion}（来源：${runtime.source ?? 'unknown'}）；Node ${env.nodeVersion ?? '?'}；profile ${env.profileDir}`
        : `DSH 运行时 ${runtimeVersion}，但无法定位当前 profile 目录（文件类检查无法进行；不是通过）`)
      : '无法读取运行时版本',
    {
      evidence: [
        `runtime: ${runtimeVersion ?? 'unknown'} (source=${runtime.source ?? 'unknown'})`,
        `node: ${env.nodeVersion ?? '?'}；platform: ${env.platform ?? process.platform}；pid: ${env.pid ?? '?'}`,
        `DSH_HOME: ${env.dshHome ?? '?'}；profileDir: ${env.profileDir ?? '?'}；profileName: ${env.profileName ?? '?'}`,
        `installDir: ${env.installDir ?? '?'}；webUrl: ${env.webUrl ?? '?'}`,
        `collectedAt: ${collectedAt}`,
      ],
      suggestion: runtimeVersion ? '' : '在 DSH 内运行时由 cordisInspect Runtime.getVersion 提供；离线快照需提供 runtimeVersion。',
    }))

  /* ---------- live sources (C1) ---------- */
  const liveErrors = Array.isArray(live.errors) ? live.errors : []
  checks.push(makeCheck('C1.liveSources', '真实运行 profile 只读采集（live 数据源）',
    live.available ? (liveErrors.length ? 'warn' : 'pass') : 'skip',
    live.available
      ? `采集方式：${live.mode ?? 'live'}；rows=${Array.isArray(live.rows) ? live.rows.length : 'N/A'} configs=${Array.isArray(live.configs) ? live.configs.length : 'N/A'}${live.configsComplete === false ? '（快照不完整）' : ''} tools=${Array.isArray(live.tools) ? live.tools.length : 'N/A'} clientGraph=${live.clientGraph ? '有' : '无'}`
      : `未提供 live 数据（${live.reason ?? '无'}）；只运行了文件级静态检查`,
    { evidence: [`mode=${live.mode ?? 'none'}`, `rowsSource=${live.rowsSource ?? '-'}`, `configsSource=${live.configsSource ?? '-'}`, `toolsSource=${live.toolsSource ?? '-'}`, `clientGraphSource=${live.clientGraphSource ?? '-'}`, ...liveErrors.map((e) => `采集错误: ${e}`)], suggestion: liveErrors.length ? '部分 live 数据源不可用，相关检查标 unknown/skip；在 DSH 内运行本插件可获得完整 live 数据。' : '' }))

  /* ---------- declarations (A4) — 先算，供 A2 分类引用 ---------- */
  const declOut = checkDeclarations({ installed: files.installed ?? [], runtimeVersion })

  /* ---------- A2 rows ---------- */
  const rs = rowStats(live.rows)
  const isLive = live.available === true
  if (!isLive || !Array.isArray(live.rows)) {
    checks.push(makeCheck('A2.rows', '插件行状态（enabled / fiberPhase）', 'unknown', '没有 live 行数据（pluginManager/listPlugins 不可用或快照未提供）', { evidence: [] }))
  } else {
    const declByName = new Map(declOut.declarations.map((d) => [d.name, d]))
    const classified = rs.notActiveItems.map((r) => {
      const decl = declByName.get(r.moduleName)
      let likely = 'inactive-or-refused'
      if (r.fiberPhase === 'failed') likely = 'load-failed'
      else if (r.fiberPhase === 'pending' || r.fiberPhase === 'loading' || r.fiberPhase === 'unloading') likely = 'transitional'
      else if (decl && decl.verdict === 'reject') likely = 'stale-declaration-suspected'
      else if (decl && decl.declared === 'none') likely = 'inactive-no-gate'
      return { entryId: r.entryId, moduleName: r.moduleName, patchId: r.patchId ?? null, enabled: r.enabled, fiberPhase: r.fiberPhase, diagnostic: r.diagnostic ?? null, readOnlyReason: r.readOnlyReason ?? null, likely }
    })
    const enabledNotActive = rs.enabledNotActive
    const evidence = [
      `总行数 ${rs.total}：enabled ${rs.enabled}（active ${rs.active}，未 active ${rs.enabledNotActive}），用户关闭/未启用 ${rs.disabled}`,
      `fiberPhase 分布：${Object.entries(rs.byPhase).map(([k, v]) => `${k}=${v}`).join(', ')}`,
      ...classified.slice(0, 15).map((c) => `! ${c.entryId}（${c.moduleName}）enabled=true fiberPhase=${c.fiberPhase} 推测=${c.likely}`),
    ]
    checks.push(makeCheck('A2.rows', '插件行状态（enabled / fiberPhase）', enabledNotActive > 0 ? 'fail' : 'pass',
      enabledNotActive > 0 ? `${enabledNotActive}/${rs.enabled} 个 enabled 行未 active（active ${rs.active}/${rs.total}）` : `${rs.active}/${rs.total} 行 active；enabled ${rs.enabled} 行全部 active；${rs.disabled} 行未启用（用户关闭/默认关闭，不是失败）`,
      { evidence, suggestion: enabledNotActive > 0 ? '对每条未 active 行：若声明不接受运行时（A4）先修声明或升级版本；fiber failed 看 diagnostic 与日志（Cannot find module / failed to load）；修完通常需重启。' : '', data: { total: rs.total, enabled: rs.enabled, active: rs.active, disabled: rs.disabled, enabledNotActive: rs.enabledNotActive, byPhase: rs.byPhase, classified } }))
  }

  checks.push(declOut.check)

  /* ---------- A3 version checks ---------- */
  const pinsCheck = checkCorePins({ runtimeVersion, workspace: files.workspace ?? null })
  const copiesCheck = checkProfileCopies({ runtimeVersion, copies: files.profileCopies ?? [], known: Boolean(env.profileDir) })
  const overridesCheck = checkOverrides({ runtimeVersion, workspace: files.workspace ?? null, lock: files.lock ?? null, installedAll: files.installedAll ?? {} })
  const bundleDepsCheck = checkBundleDeps({ manifest: files.manifest ?? null, installedNames: (files.installed ?? []).map((p) => p.name), installedMissing: files.installedMissing ?? [] })
  const lockOut = checkLock({ manifest: files.manifest ?? null, lock: files.lock ?? null })
  const exemptionsCheck = checkExemptions({ runtimeVersion, raw: files.compatibility ?? null })
  checks.push(pinsCheck, copiesCheck, overridesCheck, bundleDepsCheck, lockOut.lockCheck, lockOut.gitCheck, exemptionsCheck)

  /* ---------- A5 registry candidates (optional) ---------- */
  let registryData = null
  if (registry) {
    const u = updateCandidates(registry)
    registryData = { status: 'ok', source: registry.source, probedAt: registry.probedAt, results: u.results }
    checks.push(makeCheck('A5.registryCandidates', 'registry 更新候选（只读建议）', u.errors.length && u.results.length === u.errors.length ? 'unknown' : 'pass',
      `查询 ${u.results.length} 个 registry 依赖：${u.updates.length} 个有更新版本（其中 ${u.latestRejected.length} 个 latest 不接受当前运行时 ${runtimeVersion}）${u.errors.length ? `；${u.errors.length} 个查询失败` : ''}`,
      { evidence: u.results.map((r) => r.status === 'ok' ? `${r.name}: installed ${r.installed} → latest ${r.latest}（${r.updateAvailable ? '有更新' : '已是最新'}；latest 接受当前运行时=${r.latestAcceptsRuntime}）${r.acceptingCandidate ? `；接受当前运行时的最高候选=${r.acceptingCandidate}` : ''}` : `${r.name}: 查询失败 ${r.error}`), suggestion: '仅为建议，不安装/不升级；0.4 起优先调用官方 plugin_manager.listVersions。', data: registryData }))
  } else {
    checks.push(makeCheck('A5.registryCandidates', 'registry 更新候选（只读建议）', 'skip', '未开启在线 registry 查询（默认离线；compat_check 传 online:true 可只读查询 npm metadata）', { evidence: ['offline：没有网络请求'] }))
  }

  /* ---------- B1 patch ---------- */
  const knownPackages = { runtime: files.runtimePackageNames ?? [], profile: (files.profilePackageNames ?? []) }
  const patchOut = lintPatch({ patchParsed: files.patchParsed ?? null, configs: live.configs ?? null, rows: live.rows ?? null, knownPackages })
  checks.push(patchOut.check)
  const presetRefsOut = lintPresetRefs({ patchParsed: files.patchParsed ?? null, knownPackages })
  checks.push(presetRefsOut.check)

  /* ---------- B2 preset drift ---------- */
  const runtimePresets = files.runtimePresets ?? []
  let presetOut
  if (!isLive || !Array.isArray(live.configs)) {
    // 仍可做静态对比（不依赖 live），仅 liveOnly 提示缺失
    presetOut = checkPresetDrift({ userPatchParsed: files.patchParsed ?? null, runtimePresets, knownPackages, livePresetPatchIds: [] })
  } else {
    const livePresetPatchIds = [...new Set(live.configs.filter((c) => c.name === '@deepseek-ai/dsh-agent-preset').map((c) => c.patchId))]
    presetOut = checkPresetDrift({ userPatchParsed: files.patchParsed ?? null, runtimePresets, knownPackages, livePresetPatchIds })
  }
  checks.push(presetOut.check)

  /* ---------- B3 client ---------- */
  const clientOut = checkClient({ clientGraph: live.clientGraph ?? null, installed: files.installed ?? [] })
  checks.push(clientOut.check)

  /* ---------- B4 tools ---------- */
  const toolNames = namesFromTools(live.tools ?? [])
  const toolsOut = checkTools({ toolNames, sourceNote: live.toolsSource ?? '', scoped: live.toolsScoped !== false })
  checks.push(...toolsOut.checks)
  const heavyCheck = checkHeavyGuard({ guard: files.resourceGuard ?? null, toolNames })
  checks.push(heavyCheck)
  const instrCheck = checkInstructionTools({ agentsMdText: files.agentsMdText ?? '', toolNames })
  checks.push(instrCheck)

  /* ---------- B5 routes ---------- */
  const routesCheck = checkRoutes({ runtimeVersion, probe: routesProbe, notRunReason: routesProbe ? null : (live.routeProbeSkipReason ?? '无 baseUrl 或未执行探测') })
  checks.push(routesCheck)
  const docsCheck = checkAuthDocClaims({ docs: files.docs ?? [], runtimeVersion })
  checks.push(docsCheck)

  /* ---------- B6 storage ---------- */
  const storageCheck = checkStorage({ domains: files.storageDomains ?? [] })
  checks.push(storageCheck)

  /* ---------- B7 readiness ---------- */
  const readyOut = checkReadiness({ sources: files.sources ?? [], extraProfiles: files.profileConfigTexts ?? [], guide: files.upgradeGuide ?? null })
  checks.push(readyOut.check)

  /* ---------- aggregate ---------- */
  // 装配护栏：任何一个检查函数返回 undefined/非对象时，不让整个报告崩溃；隔离它并显式标 warn。
  const validChecks = checks.filter((c) => c !== null && typeof c === 'object' && typeof c.status === 'string')
  const invalidCount = checks.length - validChecks.length
  if (invalidCount > 0) {
    validChecks.push(makeCheck('internal.checksShape', '内部检查装配完整性', 'warn', `有 ${invalidCount} 个子检查未返回有效对象（已隔离；其余检查不受影响）`, { evidence: ['某个检查函数的早期返回分支形状不一致（历史缺陷：checkLock 在 lock 不可用时早期返回了 check 而非 {lockCheck,gitCheck}）', '详见本次 readErrors / 数据目录 last-error.txt；请按 internal.checksShape 修复后重跑'], data: { invalidCount } }))
  }
  const blockers = validChecks.filter((c) => c.status === 'fail').map((c) => ({ id: c.id, title: c.title, summary: c.summary, evidence: c.evidence.slice(0, 8), suggestion: c.suggestion }))
  const warnings = validChecks.filter((c) => c.status === 'warn').map((c) => ({ id: c.id, title: c.title, summary: c.summary, evidence: c.evidence.slice(0, 8), suggestion: c.suggestion }))
  const unknowns = validChecks.filter((c) => c.status === 'unknown').map((c) => ({ id: c.id, title: c.title, summary: c.summary }))
  const skipped = validChecks.filter((c) => c.status === 'skip').map((c) => ({ id: c.id, title: c.title, summary: c.summary }))
  const counts = tally(validChecks)
  const status = overallStatus(validChecks)

  const needsRestartReasons = []
  if (patchOut.data.staleIds.length > 0) needsRestartReasons.push(`修补陈旧 patch id 后：工具面可能热更新，但请求头只在 resume（重启）时重写 → 必须重启后再验（Casebook B）`)
  if (toolsOut.data.missing?.length > 0 && toolsOut.data.missingUnconfirmed !== true) needsRestartReasons.push(`工具面缺 ${toolsOut.data.missing.join(', ')}：修复 patch/声明/版本门后需重启并再次核对工具面与请求头`)
  if (rs.enabledNotActive > 0) needsRestartReasons.push(`${rs.enabledNotActive} 个 enabled 行未 active：修声明或版本门后通常需要重启/重新安装`)

  const report = {
    schemaVersion: 1,
    generatedBy: { name: '@local/dsh-plugin-compat-doctor', version: meta.toolVersion ?? TOOL_VERSION },
    readOnly: true,
    collectedAt,
    durationMs: meta.durationMs ?? null,
    source: meta.source ?? (live.mode === 'snapshot' ? 'real-profile-snapshot' : live.available ? (meta.source ?? 'live') : 'files-only'),
    trigger: meta.trigger ?? null,
    runtime: {
      version: runtimeVersion, source: runtime.source ?? null,
      node: env.nodeVersion ?? null, platform: env.platform ?? null, pid: env.pid ?? null,
      dshHome: env.dshHome ?? null, profileName: env.profileName ?? null, profileDir: env.profileDir ?? null,
      installDir: env.installDir ?? null, webUrl: env.webUrl ?? null,
    },
    summary: { status, counts, blockers: blockers.length, warnings: warnings.length, unknowns: unknowns.length, skipped: skipped.length },
    checks: validChecks,
    blockers, warnings, unknowns, skipped,
    rows: { total: rs.total, enabled: rs.enabled, active: rs.active, disabled: rs.disabled, enabledNotActive: rs.enabledNotActive, byPhase: rs.byPhase, green: rs.green, activeRate: rs.activeRate, source: live.rowsSource ?? null, mode: live.mode ?? null },
    bundles: buildBundles(files.manifest ?? null, files.installed ?? []),
    declarations: declOut.declarations,
    versionCheck: {
      status: worstStatus([pinsCheck.status, copiesCheck.status, overridesCheck.status, lockOut.lockCheck.status, lockOut.gitCheck.status, exemptionsCheck.status]),
      runtimeVersion,
      runtimeCopiesChecked: (files.profileCopies ?? []).length,
      pins: pinsCheck.data?.pins ?? [],
      mismatchedPins: pinsCheck.data?.mismatched ?? [],
      overridesWarnings: overridesCheck.data?.warnings ?? [],
      allowBuilds: overridesCheck.data?.allowBuilds ?? {},
      lock: lockOut.data,
      gitPins: lockOut.data.git,
    },
    exemptions: { entries: exemptionsCheck.data?.entries ?? [], readerWarnings: exemptionsCheck.data?.readerWarnings ?? [] },
    patchCheck: {
      status: patchOut.check.status, summary: patchOut.check.summary,
      overrideCount: patchOut.data.overrideCount, matchedCount: patchOut.data.matchedCount, effectiveCount: patchOut.data.effectiveCount,
      livePatchIdCount: patchOut.data.livePatchIdCount, staleIds: patchOut.data.staleIds,
      duplicateIds: patchOut.data.duplicateIds, nameMismatches: patchOut.data.nameMismatches,
      items: patchOut.data.items, insertions: patchOut.data.insertions,
      presetRefs: { status: presetRefsOut.check.status, summary: presetRefsOut.check.summary, problems: presetRefsOut.problems },
    },
    presetDrift: {
      status: presetOut.check.status, summary: presetOut.check.summary,
      officialFiles: presetOut.data.officialFiles,
      presets: presetOut.data.presets, drifted: presetOut.data.drifted,
    },
    clientChecks: { ...clientOut.data, status: clientOut.check.status, summary: clientOut.check.summary },
    tools: {
      status: worstStatus(toolsOut.checks.map((c) => c.status).concat([heavyCheck.status, instrCheck.status])),
      summary: toolsOut.checks[0].summary,
      total: toolsOut.data.total,
      names: toolsOut.data.names,
      missing: toolsOut.data.missing ?? [],
      missingUnconfirmed: toolsOut.data.missingUnconfirmed === true,
      scoped: live.toolsScoped ?? null,
      legacyPresent: toolsOut.data.legacyPresent ?? [],
      duplicates: toolsOut.data.duplicates ?? [],
      source: live.toolsSource ?? null,
      heavyGuard: { status: heavyCheck.status, summary: heavyCheck.summary, ...(heavyCheck.data ?? {}) },
      instructionTools: { status: instrCheck.status, summary: instrCheck.summary, ...(instrCheck.data ?? {}) },
    },
    routes: {
      status: worstStatus([routesCheck.status, docsCheck.status]),
      summary: routesCheck.summary,
      ...(routesCheck.data ?? {}),
      authDocClaims: { status: docsCheck.status, summary: docsCheck.summary, stale: docsCheck.data?.stale ?? [] },
    },
    storage: { status: storageCheck.status, summary: storageCheck.summary, domains: storageCheck.data?.domains ?? [], note: '只读列出；0.4 迁移影响未自动判定' },
    upgradeReadiness: { ...readyOut.readiness, summary: readyOut.check.summary, status: readyOut.check.status },
    needsRestart: { needed: needsRestartReasons.length > 0, reasons: needsRestartReasons },
    skippedReasons: skipped,
    readErrors,
    outputs: meta.outputs ?? null,
  }

  report.rows.notActiveClassified = rs.notActiveItems.map((r) => ({ entryId: r.entryId, moduleName: r.moduleName, patchId: r.patchId ?? null, fiberPhase: r.fiberPhase, enabled: r.enabled }))
  return report
}

/* ------------------------------ Markdown ------------------------------ */

const ICON = { pass: '✅ pass', warn: '⚠️ warn', fail: '❌ fail', skip: '⏭️ skip', unknown: '❔ unknown' }

export function renderMarkdown(report) {
  const L = []
  const p = (s = '') => L.push(s)
  p('# DSH 插件兼容体检报告')
  p()
  p(`- 生成时间：${report.collectedAt}`)
  p(`- 生成器：${report.generatedBy.name}@${report.generatedBy.version}（**只读诊断**，不修改 profile / 不安装 / 不豁免）`)
  p(`- 数据来源模式：${report.source}${report.trigger ? `（触发：${report.trigger}）` : ''}`)
  p(`- 运行时：**${report.runtime.version ?? 'unknown'}**（来源 ${report.runtime.source ?? '?'}）；Node ${report.runtime.node ?? '?'}；DSH_HOME \`${report.runtime.dshHome ?? '?'}\`；profile \`${report.runtime.profileDir ?? '?'}\``)
  p(`- **总判定：${ICON[report.summary.status] ?? report.summary.status}** — pass ${report.summary.counts.pass} / warn ${report.summary.counts.warn} / fail ${report.summary.counts.fail} / skip ${report.summary.counts.skip} / unknown ${report.summary.counts.unknown}`)
  p()
  p('## 1. 结论速览')
  p()
  p('| 状态 | 检查项 | 摘要 |')
  p('|---|---|---|')
  for (const c of report.checks) p(`| ${ICON[c.status] ?? c.status} | \`${c.id}\` ${c.title} | ${String(c.summary).replace(/\|/gu, '\\|')} |`)
  p()
  if (report.blockers.length) {
    p('### 阻断项（fail）')
    p()
    for (const b of report.blockers) {
      p(`- **\`${b.id}\` ${b.title}**：${b.summary}`)
      for (const e of b.evidence) p(`  - ${e}`)
      if (b.suggestion) p(`  - 建议：${b.suggestion}`)
    }
    p()
  }
  if (report.warnings.length) {
    p('### 警告项（warn，非阻断但需知悉）')
    p()
    for (const w of report.warnings) {
      p(`- **\`${w.id}\` ${w.title}**：${w.summary}`)
      for (const e of w.evidence.slice(0, 8)) p(`  - ${e}`)
      if (w.suggestion) p(`  - 建议：${w.suggestion}`)
    }
    p()
  }
  if (report.unknowns.length || report.skipped.length) {
    p('### 未判定 / 跳过（不能当通过）')
    p()
    for (const u of [...report.unknowns, ...report.skipped]) p(`- \`${u.id}\` ${u.title}：${u.summary}`)
    p()
  }

  p('## 2. 清单与版本声明（A）')
  p()
  p(`- 行：总 ${report.rows.total ?? '?'}，enabled ${report.rows.enabled ?? '?'}，active ${report.rows.active ?? '?'}，enabled 未 active ${report.rows.enabledNotActive ?? '?'}，未启用 ${report.rows.disabled ?? '?'}`)
  if (report.rows.notActiveClassified?.length) {
    for (const r of report.rows.notActiveClassified) p(`  - ! ${r.entryId}（${r.moduleName}）enabled=${r.enabled} fiberPhase=${r.fiberPhase}`)
  }
  p(`- bundle：${report.bundles.filter((b) => b.selected).length} 个已选；${report.bundles.filter((b) => !b.selected).length} 个已安装但未选`)
  p()
  p('| bundle（有序） | 版本 | 来源 | 已安装 |')
  p('|---|---|---|---|')
  for (const b of report.bundles.filter((x) => x.selected)) p(`| ${b.order}. ${b.name} | ${b.version ?? '?'} | ${b.sourceKind}${b.spec ? ` (${b.spec})` : ''} | ${b.installed ? '是' : '否'} |`)
  p()
  const ven = report.versionCheck
  p(`- 核心 pin：${ven.pins.map((x) => `${x.name}=${x.value}`).join('、') || '(无)'}（mismatch ${ven.mismatchedPins.length}）`)
  p(`- profile 侧 @deepseek-ai/dsh* 副本：${ven.runtimeCopiesChecked} 个`)
  p(`- lockfileVersion：${ven.lock?.lockfileVersion ?? '?'}；lock 不一致 ${ven.lock?.mismatches?.length ?? '?'} 项；git 依赖 ${ven.gitPins?.length ?? 0} 个`)
  if (ven.overridesWarnings?.length) for (const w of ven.overridesWarnings) p(`  - override/子包提示：${w}`)
  if (report.exemptions.entries.length) {
    p('- 精确豁免（风险接受，不是已兼容）：')
    for (const e of report.exemptions.entries) p(`  - ${e.packageVersion} → [${e.runtimes.join(', ')}]${e.appliesToCurrentRuntime ? '（当前运行时仍生效）' : '（当前运行时已不生效）'}`)
  } else p('- 精确豁免：无')
  p()
  p('| 包 | 版本 | 来源 | engines.dsh | 声明判定 | 说明 |')
  p('|---|---|---|---|---|---|')
  for (const d of report.declarations) p(`| ${d.name} | ${d.version ?? '?'} | ${d.sourceKind}${d.source ? ` ${d.source}` : ''} | ${d.enginesDsh === null ? '—' : `\`${d.enginesDsh}\``} | ${d.verdict} | ${String(d.reason).replace(/\|/gu, '\\|')} |`)
  p()
  p('> 声明被接受 ≠ 行为验证通过。`verifiedEvidence` 留空表示没有本插件记录的实测证据。')
  p()

  p('## 3. 静态结构检查（B）')
  p()
  p('### B1 patch id linter')
  p()
  p(`- 结果：${ICON[report.patchCheck.status]} ${report.patchCheck.summary}`)
  p(`- 顶层覆盖 ${report.patchCheck.overrideCount} 个；命中 ${report.patchCheck.matchedCount}；生效 ${report.patchCheck.effectiveCount}；live patchId ${report.patchCheck.livePatchIdCount} 个；insert 行 ${report.patchCheck.insertions}`)
  for (const it of report.patchCheck.items) {
    let line = `  - 第 ${it.line} 行 \`${it.id ?? '(无 id)'}\`${it.name ? `（name ${it.name}）` : ''} → ${it.status}`
    if (it.status === 'missing-id') {
      line += `；同 moduleName 候选：${it.candidates.filter((c) => c.why === 'same-moduleName').map((c) => `\`${c.patchId}\``).join(', ') || '(无)'}；其它候选：${it.candidates.filter((c) => c.why !== 'same-moduleName').map((c) => `\`${c.patchId}\`(${c.why}${c.score ? ' ' + c.score : ''})`).join(', ') || '(无)'}`
      if (it.nameKnown === false) line += `；模块名不存在${it.nameCandidates?.length ? `，包名候选：${it.nameCandidates.map((c) => `\`${c.name}\`(${c.why}${c.score ? ' ' + c.score : ''})`).join(', ')}` : ''}`
    } else if (it.live) line += `；live ${it.live.entryId} name=${it.live.name} config=${it.live.configStatus}${it.live.fiberPhase ? ` fiber=${it.live.fiberPhase}` : ''}`
    p(line)
  }
  if (report.patchCheck.presetRefs) p(`- preset 内嵌行：${ICON[report.patchCheck.presetRefs.status]} ${report.patchCheck.presetRefs.summary}`)
  p()
  p('### B2 preset 漂移')
  p()
  p(`- 结果：${ICON[report.presetDrift.status]} ${report.presetDrift.summary}`)
  for (const pr of report.presetDrift.presets) {
    if (pr.kind === 'official-override') {
      p(`  - ${pr.patchRowId}（第 ${pr.userLine} 行）：顶层 ${pr.userTopLevelCount} vs 官方 ${pr.officialTopLevelCount}（${pr.officialFile ?? '?'}）${pr.aligned ? ' → 一致' : ` → 缺 [${pr.missing.join(', ')}] 多 [${pr.extra.join(', ')}]${pr.renamed.length ? ` 改名 ${pr.renamed.map((r) => `${r.from}→${r.to}`).join(', ')}` : ''}${pr.moduleMissing?.length ? ` 模块不存在 ${pr.moduleMissing.map((m) => `${m.id}:${m.name}`).join(', ')}` : ''}`}`)
    } else p(`  - ${pr.patchRowId}（自定义 preset，${pr.userTopLevelCount} 顶层项）仅列出`)
  }
  p()
  p('### B3 Client / UI')
  p()
  p(`- 结果：${ICON[report.clientChecks.status]} ${report.clientChecks.summary}`)
  p(`- 自动断言只覆盖：bundle 入表、重复模块 id、id 归属。**真实渲染/交互未自动验证**，需人工清单：`)
  for (const m of report.clientChecks.manualChecklist ?? []) p(`  - [ ] ${m.item}`)
  p()
  p('### B4 工具面')
  p()
  p(`- 结果：${ICON[report.tools.status]} 共 ${report.tools.total} 个工具；${report.tools.missingUnconfirmed ? `unscoped root 视图未见（未确认，非 fail）：${report.tools.missing.join(', ')}` : `缺失：${report.tools.missing.join(', ') || '无'}`}；旧名残留：${report.tools.legacyPresent.join(', ') || '无'}`)
  p(`- resource-guard heavy 盲区：${ICON[report.tools.heavyGuard.status]} ${report.tools.heavyGuard.summary}`)
  if (report.tools.heavyGuard.blind?.length) for (const b of report.tools.heavyGuard.blind.slice(0, 20)) p(`  - 未覆盖：${b.tool}（${b.why}）`)
  p(`- 指令点名工具：${ICON[report.tools.instructionTools.status]} ${report.tools.instructionTools.summary}`)
  p()
  p('### B5 路由 / 鉴权语义')
  p()
  p(`- 结果：${ICON[report.routes.status]} ${report.routes.summary}`)
  if (report.routes.probed) {
    for (const r of report.routes.routes ?? []) p(`  - ${r.pass ? '✓' : '✗'} ${r.path}（${r.plugin}）：status ${r.status ?? 'ERR'}，content-type ${r.contentType ?? '(none)'}（期望无凭据 ${r.expectedNoCookie}）`)
    p(`  - 对照未知路径 ${report.routes.control?.path}：status ${report.routes.control?.status ?? 'ERR'}（期望 404）`)
  }
  p(`- 文档口径：${ICON[report.routes.authDocClaims.status]} ${report.routes.authDocClaims.summary}`)
  p()
  p('### B6 / B7 0.4 就绪提示（静态前瞻，不代表当前可用）')
  p()
  p(`- 存储：${ICON[report.storage.status]} ${report.storage.summary}`)
  for (const d of report.storage.domains ?? []) p(`  - ${d.name}${d.kind === 'dir' ? '/' : ''}${d.bytes !== undefined ? ` (${d.bytes} B)` : ''}${d.note ? ` — ${d.note}` : ''}`)
  p(`- 升级影响面（目标 ${report.upgradeReadiness.target}）：${ICON[report.upgradeReadiness.status]} ${report.upgradeReadiness.summary}`)
  for (const it of report.upgradeReadiness.items ?? []) {
    if (it.hitCount > 0) {
      p(`  - [${it.severity}] ${it.title}：${it.hitCount} 处`)
      for (const h of it.hits.slice(0, 6)) p(`    - ${h.plugin}/${h.file}:${h.line} — \`${String(h.text).slice(0, 120).replace(/`/gu, "'")}\``)
    }
  }
  p()
  p('## 4. needsRestart')
  p()
  p(report.needsRestart.needed ? `- **需要重启后再验**：\n${report.needsRestart.reasons.map((r) => `  - ${r}`).join('\n')}` : '- 当前没有因诊断结论而必须重启后复验的项（若做了修复，按对应建议重启后再验一次）')
  p()
  if (report.readErrors?.length) {
    p('## 5. 采集错误')
    p()
    for (const e of report.readErrors) p(`- ${e}`)
    p()
  }
  p('---')
  p(`_本报告由 ${report.generatedBy.name}@${report.generatedBy.version} 以只读方式生成；未修改真实 profile、未安装/升级任何插件、未写入豁免。未知/跳过项不等于通过。_`)
  return L.join('\n') + '\n'
}

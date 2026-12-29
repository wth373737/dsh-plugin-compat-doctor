/**
 * 管线 A 的版本文件 / 一致性检查（A3）。
 * 全部是纯函数：输入来自采集层（真实 profile 文件或 fixture），便于单测。
 */
import { makeCheck } from '../check.js'
import { satisfies, parseVersion } from '../semver.js'
import { sourceKind } from './declarations.js'

function cleanVersion(v) {
  // pnpm lock 的 version 可能带 peer 后缀：0.8.3(@deepseek-ai/schemastery@3.20.1)
  if (typeof v !== 'string') return null
  const idx = v.indexOf('(')
  return idx >= 0 ? v.slice(0, idx) : v
}

/** 运行时 pin：overrides 里的 @deepseek-ai/* 必须严格等于运行时版本。 */
export function checkCorePins({ runtimeVersion, workspace }) {
  if (workspace === null || workspace === undefined) {
    return makeCheck('A3.pins', '核心包 pin（overrides）== 运行时', 'unknown', 'pnpm-workspace.yaml 未读取/解析失败，无法检查 overrides（不是“没有 pin”）', { evidence: ['workspace 数据不可用（文件缺失或 yaml 解析失败；见 readErrors）'], suggestion: '修复 profile 定位 / pnpm-workspace.yaml 读取后重跑。', data: { pins: [], mismatched: [] } })
  }
  const overrides = workspace?.overrides !== null && typeof workspace?.overrides === 'object' ? workspace.overrides : {}
  const core = Object.entries(overrides).filter(([k]) => k.startsWith('@deepseek-ai/'))
  const mismatched = core.filter(([k, v]) => String(v).trim() !== runtimeVersion).map(([k, v]) => ({ name: k, value: v, expected: runtimeVersion }))
  const evidence = core.length === 0
    ? ['pnpm-workspace.yaml 的 overrides 中没有任何 @deepseek-ai/* 条目']
    : core.map(([k, v]) => `${k}: ${v}${String(v).trim() === runtimeVersion ? ' ✓' : ` ✗（运行时 ${runtimeVersion}）`}`)
  if (core.length === 0) {
    return makeCheck('A3.pins', '核心包 pin（overrides）== 运行时', 'warn', '未发现 @deepseek-ai/* 的核心 pin；第三方依赖可能把核心包拉到别的版本', { evidence, suggestion: '在 pnpm-workspace.yaml 的 overrides 里把 @deepseek-ai/dsh-* 钉到运行时版本（参考 dsh-version-check.ps1 与 runbook §2）。', data: { pins: [], mismatched } })
  }
  if (mismatched.length > 0) {
    return makeCheck('A3.pins', '核心包 pin（overrides）== 运行时', 'fail', `${mismatched.length}/${core.length} 个核心 pin 与运行时 ${runtimeVersion} 不一致`, { evidence, suggestion: '把不一致的 override 改成运行时版本（0.4 起优先由官方 plugin_manager 处理）。pin 不等可能让必需插件不激活、启动失败。只读诊断，不自动改。', data: { pins: core.map(([k, v]) => ({ name: k, value: v })), mismatched } })
  }
  return makeCheck('A3.pins', '核心包 pin（overrides）== 运行时', 'pass', `${core.length} 个 @deepseek-ai/* override 全部等于运行时 ${runtimeVersion}（${core.map(([k]) => k.replace('@deepseek-ai/', '')).join(', ')}）`, { evidence, data: { pins: core.map(([k, v]) => ({ name: k, value: v })), mismatched: [] } })
}

/** profile 里解析出的 @deepseek-ai/dsh* 副本版本 vs 运行时。 */
export function checkProfileCopies({ runtimeVersion, copies, known = true }) {
  if (known === false) {
    return makeCheck('A3.profileCopies', 'profile 内 @deepseek-ai/dsh* 副本 == 运行时', 'unknown', 'profile 目录未定位，无法扫描 node_modules 中的 @deepseek-ai/dsh* 副本', { evidence: ['未找到 profileDir（见 readErrors / A1）；不能把“没扫描”当“没有副本”'], data: { checked: 0, mismatched: [] } })
  }
  const list = (copies ?? []).filter((c) => typeof c.name === 'string' && c.name.startsWith('@deepseek-ai/dsh'))
  const mismatched = list.filter((c) => c.version !== runtimeVersion)
  if (list.length === 0) {
    return makeCheck('A3.profileCopies', 'profile 内 @deepseek-ai/dsh* 副本 == 运行时', 'pass', `profile node_modules 内没有独立的 @deepseek-ai/dsh* 副本（由运行时自带），无需比对`, { evidence: [`在 ${'{profileDir}'}/node_modules 下递归未找到 @deepseek-ai/dsh* 包（0 个）`], data: { checked: 0, mismatched: [] } })
  }
  if (mismatched.length > 0) {
    return makeCheck('A3.profileCopies', 'profile 内 @deepseek-ai/dsh* 副本 == 运行时', 'fail', `${mismatched.length}/${list.length} 个 profile 侧副本与运行时 ${runtimeVersion} 不一致`, { evidence: mismatched.map((c) => `${c.name}@${c.version} ≠ ${runtimeVersion}（${c.path}）`), suggestion: '按 dsh-version-check.ps1 的思路重新安装/对齐这些副本；不要手改 node_modules 里的 registry 包。', data: { checked: list.length, mismatched } })
  }
  return makeCheck('A3.profileCopies', 'profile 内 @deepseek-ai/dsh* 副本 == 运行时', 'pass', `${list.length} 个 profile 侧 @deepseek-ai/dsh* 副本与运行时 ${runtimeVersion} 一致`, { evidence: list.map((c) => `${c.name}@${c.version} ✓`), data: { checked: list.length, mismatched: [] } })
}

/** 第三方 override / 子包版本漂移 / allowBuilds。 */
export function checkOverrides({ runtimeVersion, workspace, lock, installedAll }) {
  if (workspace === null || workspace === undefined) {
    return makeCheck('A3.overrides', '第三方 override / 子包版本 / allowBuilds', 'unknown', 'pnpm-workspace.yaml 未读取/解析失败，无法检查第三方 override 与 allowBuilds', { evidence: ['workspace 数据不可用（见 readErrors）'], data: { thirdPartyOverrides: [], familyDrift: [], allowBuilds: {}, warnings: [] } })
  }
  const overrides = workspace?.overrides !== null && typeof workspace?.overrides === 'object' ? workspace.overrides : {}
  const thirdParty = Object.entries(overrides).filter(([k]) => !k.startsWith('@deepseek-ai/'))
  const evidence = []
  const warnings = []
  for (const [name, value] of thirdParty) {
    if (name.startsWith('@linxin666/')) {
      warnings.push(`第三方子包 override：${name} → ${value}（可能把子包拉回旧线，与主包 engines/peer 冲突）`)
    } else {
      warnings.push(`第三方 override：${name} → ${value}（请人工核对该版本是否接受运行时 ${runtimeVersion}）`)
    }
  }
  evidence.push(...warnings)
  if (thirdParty.length === 0) evidence.push('overrides 中没有第三方条目（没有把 @linxin666 等子包钉回旧线）')

  // 同一 scope 的 @linxin666/* 子包版本 vs 主包
  const familyDrift = []
  if (installedAll && typeof installedAll === 'object') {
    const mainName = '@linxin666/dsh-web-all'
    const main = installedAll[mainName]
    if (main && typeof main.version === 'string') {
      const peers = Object.entries(installedAll).filter(([n]) => n.startsWith('@linxin666/') && n !== mainName)
      for (const [n, p] of peers) {
        if (typeof p?.version === 'string' && p.version !== main.version) familyDrift.push({ name: n, version: p.version, main: main.version })
      }
      if (familyDrift.length > 0) warnings.push(`@linxin666 子包版本与主包 ${main.version} 不一致：${familyDrift.map((d) => `${d.name}@${d.version}`).join(', ')}`)
      else evidence.push(`@linxin666 子包与主包版本一致（主包 ${main.version}，子包 ${peers.length} 个）`)
    }
  }
  const allowBuilds = workspace?.allowBuilds !== null && typeof workspace?.allowBuilds === 'object' ? workspace.allowBuilds : {}
  const allowNames = Object.keys(allowBuilds)
  const allowAbnormal = allowNames.filter((n) => allowBuilds[n] !== true && allowBuilds[n] !== false)
  if (allowNames.length > 0) evidence.push(`allowBuilds 已授权构建脚本：${allowNames.map((n) => `${n}=${allowBuilds[n]}`).join(', ')}`)
  if (allowAbnormal.length > 0) warnings.push(`allowBuilds 中有非布尔值：${allowAbnormal.join(', ')}`)
  const lockText = lock ? JSON.stringify(Object.keys(lock.packages ?? {})) : null
  if (lockText) {
    const notInLock = allowNames.filter((n) => allowBuilds[n] === true && !lockText.includes(n))
    if (notInLock.length > 0) warnings.push(`allowBuilds 中的 ${notInLock.join(', ')} 未在 lockfile 的 packages 中找到（可能多余）`)
  }

  let status = 'pass'
  if (warnings.length > 0) status = 'warn'
  const summary = status === 'pass' ? '没有第三方 override / 子包版本漂移 / allowBuilds 异常' : `发现 ${warnings.length} 条需要人工核对的 override / 子包 / allowBuilds 风险`
  return makeCheck('A3.overrides', '第三方 override / 子包版本 / allowBuilds', status, summary, { evidence, suggestion: status === 'warn' ? '逐条核对第三方 override：若只是历史遗留的旧线 pin，实测后移除；不要用 override 掩盖不同版本子包间的不兼容。只读诊断，不自动改。' : '', data: { thirdPartyOverrides: thirdParty.map(([name, value]) => ({ name, value })), familyDrift, allowBuilds, warnings } })
}

/** bundle 选择 ↔ dependencies ↔ 实际安装。 */
export function checkBundleDeps({ manifest, installedNames, installedMissing }) {
  if (manifest === null || manifest === undefined) {
    return makeCheck('A3.bundleDeps', 'bundle 选择 ↔ dependencies ↔ 实际安装', 'unknown', 'profile package.json 未读取/解析失败，无法核对 bundle 选择与依赖', { evidence: ['manifest 不可用（见 readErrors）'], data: { bundleCount: 0, depsCount: 0, installProvided: [], missing: [], notSelected: [], duplicates: [] } })
  }
  const deps = manifest?.dependencies && typeof manifest.dependencies === 'object' ? manifest.dependencies : {}
  const bundles = Array.isArray(manifest?.dsh?.profile?.bundles) ? manifest.dsh.profile.bundles : []
  const installed = new Set(installedNames ?? [])
  const evidence = []
  const missing = []
  const provided = []
  for (const name of bundles) {
    if (Object.prototype.hasOwnProperty.call(deps, name)) {
      if (!installed.has(name)) missing.push({ name, why: '声明在 dependencies 但 node_modules 中未找到安装副本' })
    } else if (installed.has(name)) {
      provided.push(name)
    } else {
      missing.push({ name, why: '既不在 dependencies 也不在已安装包中（install-provided 包？）' })
    }
  }
  for (const name of installedMissing ?? []) missing.push({ name, why: 'dependencies 中的包未安装/无法解析 package.json' })
  const dupBundles = bundles.filter((n, i) => bundles.indexOf(n) !== i)
  const notSelected = Object.keys(deps).filter((n) => !bundles.includes(n))
  evidence.push(`dsh.profile.bundles ${bundles.length} 项；dependencies ${Object.keys(deps).length} 项；安装可解析 ${installed.size} 项`)
  evidence.push(provided.length ? `install-provided（运行时自带，不在 dependencies）：${provided.join(', ')}` : '所有已选 bundle 都来自 dependencies 或运行时自带包')
  if (notSelected.length) evidence.push(`dependencies 中已安装但未选入 bundles（可能是用户停用）：${notSelected.join(', ')}`)
  for (const m of missing) evidence.push(`✗ ${m.name}: ${m.why}`)
  if (dupBundles.length) evidence.push(`✗ bundles 列表有重复：${[...new Set(dupBundles)].join(', ')}`)
  let status = 'pass'
  if (missing.length > 0) status = 'fail'
  else if (dupBundles.length > 0) status = 'warn'
  const summary = status === 'pass' ? `${bundles.length} 个已选 bundle 与 dependencies / 安装状态一一对应` : status === 'fail' ? `${missing.length} 个已选 bundle 与安装/依赖不对应` : `bundles 列表有重复项`
  return makeCheck('A3.bundleDeps', 'bundle 选择 ↔ dependencies ↔ 实际安装', status, summary, { evidence, suggestion: status === 'fail' ? '核对 package.json：已选 bundle 必须在 dependencies 里或是运行时自带包；缺失的包需要重新安装（只读诊断，不自动执行）。' : '', data: { bundleCount: bundles.length, depsCount: Object.keys(deps).length, installProvided: provided, missing, notSelected, duplicates: [...new Set(dupBundles)] } })
}

function analyzeGitSpec(spec) {
  // github:owner/repo[#ref] / git+https://...#ref ...
  const s = String(spec)
  const hash = s.indexOf('#')
  const ref = hash >= 0 ? s.slice(hash + 1) : null
  let kind = 'default-branch'
  if (ref) {
    if (/^[0-9a-f]{40}$/iu.test(ref)) kind = 'commit'
    else if (/^[0-9a-f]{7,39}$/iu.test(ref)) kind = 'short-commit'
    else if (ref.startsWith('semver:')) kind = 'semver-range'
    else kind = 'tag-or-branch'
  }
  return { ref, kind, fixedCommit: kind === 'commit' }
}

/** lockfile 实际版本 vs 声明版本；git 依赖的 pin 方式。 */
export function checkLock({ manifest, lock }) {
  if (!lock || typeof lock !== 'object') {
    // 重要：正常分支返回 {lockCheck, gitCheck, data}，早期返回必须保持同一形状，
    // 否则 buildReport 的 checks.push(lockOut.lockCheck, lockOut.gitCheck) 会把 undefined
    // 塞进 checks 数组，后续 filter(c => c.status) 崩溃（真实 live 环境踩过的缺陷）。
    return {
      lockCheck: makeCheck('A3.lock', 'pnpm-lock.yaml 实际版本 ↔ package.json 声明', 'unknown', '无法读取/解析 pnpm-lock.yaml', { evidence: ['pnpm-lock.yaml 缺失或不可解析（yaml 库不可用也走这里）'], suggestion: '确认 pnpm-lock.yaml 可读且运行时的 yaml 包可解析；A3.gitPins 同样无法判定。' }),
      gitCheck: makeCheck('A3.gitPins', 'git 依赖的 pin 方式（0.4 只有固定 commit 可被官方更新）', 'unknown', 'lockfile 不可用，无法读取 git 依赖的锁定 sha', { evidence: ['pnpm-lock.yaml 缺失或不可解析'] }),
      data: { lockfileVersion: null, checked: 0, mismatches: [], git: [] },
    }
  }
  const deps = manifest?.dependencies && typeof manifest.dependencies === 'object' ? manifest.dependencies : {}
  const imp = lock.importers?.['.'] ?? lock.importers?.['.'] ?? {}
  const locked = imp.dependencies && typeof imp.dependencies === 'object' ? imp.dependencies : {}
  const evidence = []
  const mismatches = []
  const git = []
  let checked = 0
  for (const [name, spec] of Object.entries(deps)) {
    const kind = sourceKind(spec)
    const entry = locked[name]
    if (kind === 'git') {
      const g = analyzeGitSpec(spec)
      const resolved = entry?.version ?? null
      const shaMatch = typeof resolved === 'string' ? /tar\.gz\/([0-9a-f]{40})/iu.exec(resolved) : null
      git.push({ name, spec, pin: g.kind, ref: g.ref, lockedVersion: resolved, resolvedSha: shaMatch ? shaMatch[1] : null, resolvedAsDeclared: Boolean(entry) })
      continue
    }
    checked++
    if (!entry) { mismatches.push({ name, spec, why: 'lockfile 的 importers["."].dependencies 中没有该依赖' }); continue }
    if (String(entry.specifier ?? '') !== String(spec)) mismatches.push({ name, spec, lockedSpecifier: entry.specifier, why: 'lockfile specifier 与 package.json 不一致（lock 可能过期）' })
    const resolved = cleanVersion(entry.version)
    if (kind === 'registry') {
      if (resolved === null) { mismatches.push({ name, spec, lockedVersion: entry.version, why: 'lockfile 中被解析成非版本值' }); continue }
      if (parseVersion(spec) !== null) {
        if (resolved !== spec) mismatches.push({ name, spec, lockedVersion: resolved, why: '精确声明与 lock 解析版本不一致' })
      } else if (!satisfies(resolved, spec)) {
        mismatches.push({ name, spec, lockedVersion: resolved, why: 'lock 解析版本不满足声明的范围' })
      }
    } else if (kind === 'link' || kind === 'file') {
      if (typeof entry.version !== 'string' || !String(entry.version).startsWith(kind + ':')) mismatches.push({ name, spec, lockedVersion: entry.version, why: `${kind} 依赖未解析为 ${kind}:` })
    }
  }
  const gitFloating = git.filter((g) => g.pin === 'default-branch' || g.pin === 'tag-or-branch' || g.pin === 'semver-range' || g.pin === 'short-commit')
  evidence.push(`lockfileVersion=${lock.lockfileVersion ?? '?'}；逐项核对 ${checked} 个 registry/link 依赖：不一致 ${mismatches.length} 个`)
  for (const m of mismatches) evidence.push(`✗ ${m.name}: ${m.why}（声明 ${m.spec}，lock ${m.lockedVersion ?? m.lockedSpecifier ?? '缺失'}）`)
  for (const g of git) evidence.push(`${g.fixedCommit ? '✓' : '!'} git 依赖 ${g.name}: ${g.spec} → ${g.pin}${g.resolvedSha ? `，lock 钉到 ${g.resolvedSha.slice(0, 12)}…` : ''}`)

  const lockCheck = makeCheck('A3.lock', 'pnpm-lock.yaml 实际版本 ↔ package.json 声明', mismatches.length > 0 ? 'fail' : 'pass',
    mismatches.length > 0 ? `${mismatches.length} 个依赖的 lock 解析版本/specifier 与 package.json 不一致` : `${checked} 个 registry/link 依赖的 lock 解析版本与声明一致；git 依赖 ${git.length} 个另见 A3.gitPins`,
    { evidence, suggestion: mismatches.length ? 'lock 与 manifest 漂移：按官方流程重新安装依赖以重算 lock（本插件不自动跑 pnpm）。' : '', data: { lockfileVersion: lock.lockfileVersion ?? null, checked, mismatches, git } })

  const gitCheck = git.length === 0
    ? makeCheck('A3.gitPins', 'git 依赖的 pin 方式（0.4 只有固定 commit 可被官方更新）', 'skip', '没有 git 依赖', { evidence: [] })
    : makeCheck('A3.gitPins', 'git 依赖的 pin 方式（0.4 只有固定 commit 可被官方更新）', gitFloating.length > 0 ? 'warn' : 'pass',
      gitFloating.length > 0 ? `${gitFloating.length}/${git.length} 个 git 依赖声明为浮动引用（默认分支/tag/范围）；lock 钉住了当前 sha，但不是固定 commit 声明` : `${git.length} 个 git 依赖全部固定 commit`,
      { evidence: git.map((g) => `${g.name}: ${g.spec}（${g.pin}${g.resolvedSha ? `；lock=${g.resolvedSha.slice(0, 12)}…` : ''}）`), suggestion: gitFloating.length ? '这是信息性风险：lock 把当前安装钉在具体 sha，但 package.json 声明浮动。0.4 官方 updater 只更新固定 commit 的 git bundle；想要可更新/可复现，应把声明改成 github:owner/repo#<40位commit>。不自动改。' : '', data: { git } })

  return { lockCheck, gitCheck, data: { lockfileVersion: lock.lockfileVersion ?? null, checked, mismatches, git } }
}

/** exact-version 豁免（风险接受，不是修复）。 */
export function checkExemptions({ runtimeVersion, raw }) {
  const exemptions = raw?.exemptions
  const warnings = raw?.warnings ?? []
  const entries = []
  if (exemptions !== null && typeof exemptions === 'object') {
    for (const [key, vers] of Object.entries(exemptions)) {
      const runtimes = Array.isArray(vers) ? vers : [vers]
      entries.push({ packageVersion: key, runtimes, appliesToCurrentRuntime: runtimes.includes(runtimeVersion) })
    }
  }
  const evidence = entries.length === 0 ? ['compatibility.json 中没有精确豁免记录'] : entries.map((e) => `${e.packageVersion} → 允许运行时 [${e.runtimes.join(', ')}]${e.appliesToCurrentRuntime ? '' : '（对当前运行时不生效）'}`)
  for (const w of warnings) evidence.push(`! reader warning: ${w}`)
  if (entries.length === 0) {
    return makeCheck('A3.exemptions', 'precision 豁免（compatibility.json）', 'pass', '没有精确豁免记录', { evidence, data: { entries } })
  }
  return makeCheck('A3.exemptions', 'precision 豁免（compatibility.json）', 'warn', `${entries.length} 条 exact-version 豁免：属于风险接受，不是已兼容；运行时一变即失效`, { evidence, suggestion: '豁免只降低版本门门槛，不保证兼容。请逐条确认仍需要，并在运行时升级后重新评估；本插件不授予/不撤销豁免。', data: { entries, readerWarnings: warnings } })
}

/** 未声明版本门禁的包（A4 的补充视图，按来源分组）。 */
export function summarizeBySource(declarations) {
  const out = {}
  for (const d of declarations) {
    const k = d.sourceKind
    if (!out[k]) out[k] = { total: 0, undeclared: [] }
    out[k].total++
    if (d.declared === 'none') out[k].undeclared.push(d.name)
  }
  return out
}

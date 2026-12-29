/**
 * A4 — 每个已安装 bundle 的版本声明判定。
 *
 * 规则（来自 dsh-doc references/dsh-version.md 与 0.3.0-rc.5 运行时行为）：
 *   1. 有 engines.dsh 时只看它；
 *   2. 否则 peerDependencies 里的 `@deepseek-ai/dsh` 与 `@deepseek-ai/dsh-*` 全部要接受；
 *   3. 两者都没有 → 无条件放行，但报告标 warn（无门禁）。
 *   engines.dsh 为空字符串、非法 range 或 `workspace:` → 拒绝。
 *
 * 注意：声明被接受 ≠ 行为验证通过。verifiedEvidence 只记录事实（是否做过探针实测），
 * 绝不把 declare accept 写成验证通过。
 */
import { satisfies, validRange } from '../semver.js'
import { makeCheck } from '../check.js'

/**
 * 语义对齐 0.3.0-rc.5 运行时 dsh-app-boot 的 unmetRequirements()：
 *   - satisfies(runtime, range) = range.trim() !== '' && semver.satisfies(runtime, range, { includePrerelease: true })
 *   - engines.dsh 非 string → manifest malformed（运行时抛错）；空/非法/workspace: → 不接受
 *   - 只有 peerDependencies 时：workspace:^ / workspace:~ / workspace:* 视为接受当前运行时；其余按 semver 判定
 */
const PEER_WORKSPACE_ACCEPT = new Set(['workspace:^', 'workspace:~', 'workspace:*'])

export function evaluateDeclaration(pkg, runtimeVersion) {
  const engines = pkg?.engines
  const hasEnginesKey = engines !== null && typeof engines === 'object' && Object.prototype.hasOwnProperty.call(engines, 'dsh')
  if (hasEnginesKey) {
    const raw = engines.dsh
    if (typeof raw !== 'string') {
      return {
        declared: 'engines', rule: 'engines.dsh 存在时只看它', raw: raw ?? null, accepted: false,
        verdict: 'reject', malformed: true,
        reason: `engines.dsh 不是字符串（${JSON.stringify(raw)}）→ manifest malformed，运行时直接报错`,
      }
    }
    if (raw.trim() === '' || /^workspace:/u.test(raw.trim()) || !validRange(raw)) {
      return {
        declared: 'engines', rule: 'engines.dsh 存在时只看它', raw, accepted: false,
        verdict: 'reject', reason: `engines.dsh 为空/非法/workspace:（${JSON.stringify(raw)}）→ 拒绝所有版本`,
      }
    }
    const accepted = satisfies(runtimeVersion, raw, { includePrerelease: true })
    return {
      declared: 'engines', rule: 'engines.dsh 存在时只看它（prerelease 参与比较）', raw, accepted,
      verdict: accepted ? 'accept' : 'reject',
      reason: accepted ? `engines.dsh "${raw}" 接受 ${runtimeVersion}` : `engines.dsh "${raw}" 不接受 ${runtimeVersion}`,
    }
  }
  const peers = pkg?.peerDependencies
  const peerRanges = []
  if (peers !== null && typeof peers === 'object') {
    for (const [name, range] of Object.entries(peers)) {
      if (name === '@deepseek-ai/dsh' || name.startsWith('@deepseek-ai/dsh-')) peerRanges.push([name, range])
    }
  }
  if (peerRanges.length > 0) {
    const evaluated = peerRanges.map(([name, range]) => {
      let accepted = false
      if (typeof range === 'string') {
        const trimmed = range.trim()
        if (PEER_WORKSPACE_ACCEPT.has(trimmed)) accepted = true
        else accepted = trimmed !== '' && validRange(trimmed) && satisfies(runtimeVersion, trimmed, { includePrerelease: true })
      }
      return { name, range, accepted }
    })
    const accepted = evaluated.every((r) => r.accepted)
    return {
      declared: 'peer', rule: '无 engines.dsh 时，peerDependencies 中 @deepseek-ai/dsh* 全部要接受（prerelease 参与比较）', raw: null,
      peerRanges: evaluated, accepted, verdict: accepted ? 'accept' : 'reject',
      reason: accepted
        ? `${evaluated.length} 条 @deepseek-ai/dsh* peer 全部接受 ${runtimeVersion}`
        : `peer 不接受 ${runtimeVersion}：${evaluated.filter((r) => !r.accepted).map((r) => `${r.name}@${r.range}`).join(', ')}`,
    }
  }
  return {
    declared: 'none', rule: '既无 engines.dsh 也无 @deepseek-ai/dsh* peer → 无条件放行', raw: null,
    accepted: true, verdict: 'unconditional', reason: '没有版本门禁声明（无条件放行，风险自担）',
  }
}

/** 来源分类：link/file → 自有 link 插件；github/git → git；其余 registry。 */
export function sourceKind(spec) {
  if (typeof spec !== 'string') return 'unknown'
  const s = spec.trim()
  if (s.startsWith('link:')) return 'link'
  if (s.startsWith('file:')) return 'file'
  if (s.startsWith('github:') || s.startsWith('git+') || s.startsWith('git://') || s.startsWith('https://github.com') || /^git@/u.test(s)) return 'git'
  if (/^(workspace|portal|patch):/u.test(s)) return s.split(':')[0]
  return 'registry'
}

export function checkDeclarations({ installed, runtimeVersion }) {
  const list = []
  for (const pkg of installed) {
    const ev = evaluateDeclaration(pkg.manifest, runtimeVersion)
    list.push({
      name: pkg.name,
      version: pkg.manifest?.version ?? null,
      source: pkg.spec ?? null,
      sourceKind: pkg.sourceKind ?? sourceKind(pkg.spec),
      path: pkg.path ?? null,
      enginesDsh: pkg.manifest?.engines?.dsh ?? null,
      declared: ev.declared,
      rule: ev.rule,
      raw: ev.raw ?? null,
      verdict: ev.verdict,
      accepted: ev.accepted,
      reason: ev.reason,
      verifiedEvidence: pkg.verifiedEvidence ?? null,
      verifiedNote: '声明被接受 ≠ 行为验证通过；本字段留空表示未有本插件记录的实测证据',
    })
  }
  list.sort((a, b) => a.name.localeCompare(b.name))
  if (list.length === 0) {
    // 没读到任何已安装 bundle（如 profile 目录未定位）时不能报“全部接受”的 pass。
    const emptyCheck = makeCheck('A4.declarations', '版本声明（engines.dsh / peerDependencies）判定', 'unknown', '没有读取到任何已安装 bundle（profile 目录未定位或 node_modules 不可读），无法判定声明', { evidence: ['installed=0：这通常是采集失败，不是“0 个包全部接受”'], suggestion: '确认 profile 目录定位（Host 进程内用 configEditor/profileContext；离线用 DSH_PROFILE_DIR），修复后重跑。', data: { reject: [], undeclared: [], installProvidedUndeclared: [] } })
    return { check: emptyCheck, declarations: [], rejects: [], undeclared: [], installProvidedUndeclared: [] }
  }
  const rejects = list.filter((d) => d.verdict === 'reject')
  // 官方 install-provided bundle（@deepseek-ai/dsh-base 等随运行时版本锁定）没有 engines 属正常，不计入「无门禁」告警。
  const undeclaredAll = list.filter((d) => d.declared === 'none')
  const undeclared = undeclaredAll.filter((d) => d.sourceKind !== 'install-provided' && !d.name.startsWith('@deepseek-ai/'))
  const installProvidedUndeclared = undeclaredAll.filter((d) => d.sourceKind === 'install-provided' || d.name.startsWith('@deepseek-ai/'))
  const declaredOk = list.filter((d) => d.declared !== 'none' && d.verdict !== 'reject')

  const evidence = [
    `已检查已安装 bundle ${list.length} 个：声明接受 ${declaredOk.length}、拒绝 ${rejects.length}、无门禁声明 ${undeclared.length}（另有 ${installProvidedUndeclared.length} 个运行时自带官方 bundle 无 engines，属正常，不计告警）`,
    ...rejects.map((d) => `拒绝: ${d.name}@${d.version} — ${d.reason}（${d.path}）`),
    ...undeclared.map((d) => `无门禁: ${d.name}@${d.version}（${d.sourceKind}${d.source ? ' ' + d.source : ''}）`),
  ]

  let check
  if (rejects.length > 0) {
    check = makeCheck('A4.declarations', '版本声明（engines.dsh / peerDependencies）判定', 'fail',
      `${rejects.length} 个包的声明不接受运行时 ${runtimeVersion}（会被版本门拒绝，enabled 仍是 true 但 fiber 不 active）`,
      { evidence, suggestion: '按 dsh-upgrade-plugin 规则处理：link 插件实测后放宽 engines.dsh；registry 插件升级到声明接受的版本；不要把 allow-version 当修复。', data: { reject: rejects.map((d) => d.name), undeclared: undeclared.map((d) => d.name), installProvidedUndeclared: installProvidedUndeclared.map((d) => d.name) } })
  } else if (undeclared.length > 0) {
    check = makeCheck('A4.declarations', '版本声明（engines.dsh / peerDependencies）判定', 'warn',
      `全部声明均接受运行时 ${runtimeVersion}；但有 ${undeclared.length} 个已安装 bundle 没有任何版本门禁（无 engines.dsh 也无 @deepseek-ai/dsh* peer）`,
      { evidence, suggestion: '这些包运行时升级不会收到版本门拒绝，属于隐性风险。建议在实测后于各自 package.json 补 engines.dsh；本插件不会代改。', data: { reject: [], undeclared: undeclared.map((d) => d.name), installProvidedUndeclared: installProvidedUndeclared.map((d) => d.name) } })
  } else {
    check = makeCheck('A4.declarations', '版本声明（engines.dsh / peerDependencies）判定', 'pass',
      `${list.length} 个已安装 bundle 的声明全部接受运行时 ${runtimeVersion}`, { evidence, data: { reject: [], undeclared: [], installProvidedUndeclared: installProvidedUndeclared.map((d) => d.name) } })
  }
  return { check, declarations: list, rejects, undeclared, installProvidedUndeclared }
}

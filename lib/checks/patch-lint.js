/**
 * B1 — patch id linter（核心！win-bash 事件）。
 *
 * 输入：
 *   - patchParsed: readPatch(cordis.patch.yml 文本) 的结果
 *   - configs: live Config.listConfigs 全量条目 [{id, patchId, name, status}]
 *   - rows:    live plugin_manager listPlugins 全量行（可选，用于 enabled/fiberPhase）
 *   - knownPackages: { runtime: [@deepseek-ai/<name>...], profile: [<name>...] } 用于名字解析
 *
 * 判定：
 *   - 顶层覆盖 id 不在 live patchId 集合 → fail；候选 = 同 moduleName 的 live 行，
 *     其次 Casebook 改名表，再次 patchId 相似度。
 *   - id 命中但声明的 name ≠ live 行 moduleName → fail（覆盖会打到别的模块）。
 *   - id 命中且 name 一致 → matched / effective。
 *   - 顶层重复 id → fail（后面的覆盖会盖掉前面的）。
 *   - 覆盖声明的包名在运行时/profile/live 中都解析不到 → fail（旧包名不存在）。
 *   - 预设内嵌列表的行不是 loader patch id，单独做内部检查（B1.presetRefs）。
 */
import { makeCheck, worstStatus } from '../check.js'
import { RENAME_HINTS, topSimilar, packageBaseName } from '../similarity.js'

function buildLiveIndex(configs, rows) {
  const byPatchId = new Map()
  const byName = new Map()
  for (const c of configs ?? []) {
    if (!c || typeof c.patchId !== 'string') continue
    if (!byPatchId.has(c.patchId)) byPatchId.set(c.patchId, c)
    if (typeof c.name === 'string' && c.name.length > 0) {
      if (!byName.has(c.name)) byName.set(c.name, [])
      byName.get(c.name).push(c)
    }
  }
  const rowByPatchId = new Map()
  for (const r of rows ?? []) {
    if (r && typeof r.patchId === 'string' && !rowByPatchId.has(r.patchId)) rowByPatchId.set(r.patchId, r)
  }
  return { byPatchId, byName, rowByPatchId, livePatchIds: [...byPatchId.keys()] }
}

export function lintPatch({ patchParsed, configs, rows, knownPackages = {}, renameHints = RENAME_HINTS }) {
  const items = []
  if (!patchParsed || patchParsed.ok !== true) {
    return {
      check: makeCheck('B1.patchIds', 'cordis.patch.yml 顶层覆盖 ↔ live patchId', 'unknown',
        `无法解析 cordis.patch.yml：${patchParsed?.error ?? 'unknown error'}`, { evidence: patchParsed?.errors ?? [] }),
      data: { items: [], staleIds: [], matchedCount: 0, overrideCount: 0, livePatchIdCount: 0 },
    }
  }
  const { byPatchId, byName, rowByPatchId, livePatchIds } = buildLiveIndex(configs, rows)
  const runtimeNames = new Set((knownPackages.runtime ?? []).map(packageBaseName))
  const profileNames = new Set(knownPackages.profile ?? [])
  const liveNames = new Set([...byPatchId.values()].map((e) => e.name).filter(Boolean))
  const namePool = new Set([
    ...liveNames,
    ...(knownPackages.runtime ?? []),
    ...(knownPackages.profile ?? []),
  ])

  function knownModule(name) {
    if (typeof name !== 'string' || name.length === 0) return true
    if (name.startsWith('cordis:')) return true
    if (liveNames.has(name)) return true
    const base = packageBaseName(name)
    if (base.startsWith('@deepseek-ai/')) return runtimeNames.has(base)
    return profileNames.has(name) || profileNames.has(base)
  }

  const seen = new Map()
  for (const r of patchParsed.overrides) {
    if (typeof r.id !== 'string' || r.id.length === 0) continue
    const base = { id: r.id, name: r.name ?? null, line: r.line, disabled: r.disabled ?? null, disabledExpr: r.disabledExpr ?? null }
    const duplicateOf = seen.get(r.id)
    if (duplicateOf === undefined) seen.set(r.id, r.line)

    const live = byPatchId.get(r.id)
    const row = rowByPatchId.get(r.id)
    const liveName = row?.moduleName ?? live?.name ?? null

    if (live !== undefined) {
      if (r.name && liveName && r.name !== liveName) {
        // id 命中，但声明的模块名不同 → 命中了别的模块（或 live 已换名）
        const sameName = byName.get(r.name) ?? []
        items.push({ ...base, status: 'name-mismatch', effective: false,
          live: { patchId: live.patchId, name: liveName, configStatus: live.status, entryId: row?.entryId ?? live.id ?? null, enabled: row?.enabled ?? null, fiberPhase: row?.fiberPhase ?? null },
          candidates: sameName.filter((c) => c.patchId !== r.id).map((c) => ({ patchId: c.patchId, name: c.name, why: 'same-moduleName' })),
          detail: `id "${r.id}" 命中 live 行，但该行模块是 "${liveName}"，与 patch 声明的 "${r.name}" 不一致` })
        continue
      }
      if (duplicateOf !== undefined) {
        items.push({ ...base, status: 'duplicate-id', effective: false,
          live: { patchId: live.patchId, name: liveName, configStatus: live.status, entryId: row?.entryId ?? live.id ?? null, enabled: row?.enabled ?? null, fiberPhase: row?.fiberPhase ?? null },
          candidates: [], detail: `顶层 id "${r.id}" 重复（首次出现在第 ${duplicateOf} 行，本项在第 ${r.line} 行）；后写的覆盖会盖掉或冲突` })
        continue
      }
      const configStatus = live.status
      const fiberPhase = row?.fiberPhase ?? null
      const matchedButInactive = row !== undefined && row.enabled === true && fiberPhase !== null && fiberPhase !== 'active'
      items.push({ ...base, status: matchedButInactive ? 'matched-but-inactive' : 'matched', effective: true,
        live: { patchId: live.patchId, name: liveName, configStatus, entryId: row?.entryId ?? live.id ?? null, enabled: row?.enabled ?? null, fiberPhase },
        candidates: [],
        detail: `id "${r.id}" 命中 live 行 ${row?.entryId ?? live.id}（name=${liveName}, config=${configStatus}${fiberPhase ? `, fiber=${fiberPhase}` : ''}），覆盖生效` })
      continue
    }

    // ---- missing id: 找候选 ----
    const candidates = []
    if (r.name) {
      for (const c of byName.get(r.name) ?? []) {
        candidates.push({ patchId: c.patchId, name: c.name, why: 'same-moduleName', configStatus: c.status })
      }
    }
    const hint = renameHints[r.id]
    if (typeof hint === 'string' && byPatchId.has(hint) && !candidates.some((c) => c.patchId === hint)) {
      const c = byPatchId.get(hint)
      candidates.push({ patchId: hint, name: c.name, why: 'rename-casebook', configStatus: c.status })
    }
    for (const f of topSimilar(r.id, livePatchIds, { limit: 3, exclude: candidates.map((c) => c.patchId) })) {
      const c = byPatchId.get(f.value)
      candidates.push({ patchId: f.value, name: c.name, why: 'similar-patchId', score: Math.round(f.score * 100) / 100, configStatus: c.status })
    }
    const nameKnown = r.name ? knownModule(r.name) : null
    let nameCandidates = []
    if (r.name && nameKnown === false) {
      const hintName = renameHints[r.name]
      if (hintName && namePool.has(hintName)) nameCandidates.push({ name: hintName, why: 'rename-casebook' })
      for (const f of topSimilar(r.name, namePool, { limit: 3, min: 0.4, exclude: nameCandidates.map((c) => c.name) })) {
        if (!liveNames.has(r.name)) nameCandidates.push({ name: f.value, why: 'similar-name', score: Math.round(f.score * 100) / 100 })
      }
    }
    items.push({ ...base, status: 'missing-id', effective: false, live: null, candidates,
      nameKnown, nameCandidates,
      detail: `id "${r.id}" 在 live patchId 集合（${livePatchIds.length} 项）中不存在${candidates.length ? '；候选见 candidates' : '，未找到同名/相似 live 行'}${nameKnown === false ? `；模块名 "${r.name}" 也解析不到（旧包名？）` : ''}` })
  }

  const invalid = patchParsed.overrides.filter((r) => typeof r.id !== 'string' || r.id.length === 0)
  for (const r of invalid) {
    items.push({ id: null, name: r.name ?? null, line: r.line, status: 'override-without-id', effective: false, live: null, candidates: [], detail: `第 ${r.line} 行的顶层覆盖没有 id` })
  }

  const missing = items.filter((i) => i.status === 'missing-id')
  const nameMismatch = items.filter((i) => i.status === 'name-mismatch')
  const dup = items.filter((i) => i.status === 'duplicate-id')
  const noId = items.filter((i) => i.status === 'override-without-id')
  const inactive = items.filter((i) => i.status === 'matched-but-inactive')
  const matched = items.filter((i) => i.status === 'matched' || i.status === 'matched-but-inactive')
  const effective = items.filter((i) => i.effective === true)
  const staleIds = [...new Set([...missing.map((i) => i.id), ...dup.map((i) => i.id), ...nameMismatch.map((i) => i.id)])]

  const evidence = []
  evidence.push(`顶层 patch 项 ${patchParsed.overrides.length} 个（带 id ${items.length - noId.length}），insert 行 ${patchParsed.insertions.length}，live patchId ${livePatchIds.length} 个`)
  for (const it of items) {
    if (it.status === 'matched') evidence.push(`✓ 第 ${it.line} 行 id=${it.id} → live ${it.live.entryId}（${it.live.name}，config=${it.live.configStatus}）`)
    else if (it.status === 'missing-id') evidence.push(`✗ 第 ${it.line} 行 id=${it.id} 不命中 live patchId；同 moduleName 候选: ${it.candidates.filter((c) => c.why === 'same-moduleName').map((c) => c.patchId).join(', ') || '(无)'}；其它候选: ${it.candidates.filter((c) => c.why !== 'same-moduleName').map((c) => `${c.patchId}(${c.why}${c.score ? ' ' + c.score : ''})`).join(', ') || '(无)'}`)
    else if (it.status === 'name-mismatch') evidence.push(`✗ 第 ${it.line} 行 id=${it.id} 命中的模块是 ${it.live.name}，但 patch 写的是 ${it.name}`)
    else if (it.status === 'duplicate-id') evidence.push(`✗ 第 ${it.line} 行 id=${it.id} 重复：${it.detail}`)
    else if (it.status === 'matched-but-inactive') evidence.push(`! 第 ${it.line} 行 id=${it.id} 命中但行未激活（enabled=${it.live.enabled}, fiber=${it.live.fiberPhase}）`)
    else evidence.push(`✗ 第 ${it.line} 行：${it.detail}`)
  }

  const badCount = missing.length + nameMismatch.length + dup.length + noId.length
  let status = badCount === 0 ? 'pass' : 'fail'
  let summary
  if (badCount === 0) {
    summary = `顶层 ${items.length} 个覆盖 id 全部命中 live patchId 且模块名一致（生效 ${effective.length}/${items.length}${inactive.length ? `，其中 ${inactive.length} 行存在但未激活` : ''}）`
  } else {
    summary = `发现 ${missing.length} 个陈旧/未知 patch id${dup.length ? `、${dup.length} 个重复` : ''}${nameMismatch.length ? `、${nameMismatch.length} 个模块名不一致` : ''}${noId.length ? `、${noId.length} 个无 id 覆盖` : ''}`
  }
  const suggestion = badCount === 0 ? '' : missing.length > 0
    ? '把陈旧 id 改为候选中的新 id（保留原 config）。历史案例：dsh-win-bash → web-ui-win-bash；旧覆盖不命中会让 replacePwsh 回默认 true，win_bash 把 pwsh 从工具面撤下。本插件只给候选，不自动修改。'
    : '核对 cordis.patch.yml 中重复的 id 与 name 声明，确保每个覆盖指向正确的 live 行。'

  return {
    check: makeCheck('B1.patchIds', 'cordis.patch.yml 顶层覆盖 ↔ live patchId', status, summary, { evidence, suggestion }),
    data: {
      overrideCount: items.length,
      livePatchIdCount: livePatchIds.length,
      matchedCount: matched.length,
      effectiveCount: effective.length,
      inactiveCount: inactive.length,
      staleIds,
      missingIds: missing.map((i) => i.id),
      duplicateIds: dup.map((i) => i.id),
      nameMismatches: nameMismatch.map((i) => ({ id: i.id, declared: i.name, live: i.live.name })),
      insertions: patchParsed.insertions.length,
      items,
    },
  }
}

/**
 * 预设内嵌插件行的内部检查：id 重复、moduleName 是否可解析。
 * 对官方 preset 与自定义 preset 一视同仁（自定义不要求与官方集合一致，但内部引用要能解析）。
 */
export function lintPresetRefs({ patchParsed, knownPackages = {} }) {
  if (!patchParsed || patchParsed.ok !== true) {
    return { check: makeCheck('B1.presetRefs', 'preset 内嵌插件行：id 唯一性 / moduleName 可解析', 'unknown', '无法解析 cordis.patch.yml'), problems: [] }
  }
  const runtimeNames = new Set((knownPackages.runtime ?? []).map(packageBaseName))
  const profileNames = new Set(knownPackages.profile ?? [])
  const problems = []
  const presetSummaries = []
  for (const preset of patchParsed.presets) {
    const seen = new Map()
    const duplicates = []
    for (const row of preset.rows) {
      if (typeof row.id === 'string') {
        if (seen.has(row.id)) duplicates.push({ id: row.id, lines: [seen.get(row.id), row.line] })
        else seen.set(row.id, row.line)
      }
      const name = row.name
      if (typeof name !== 'string' || name.length === 0 || name.startsWith('cordis:')) continue
      const base = packageBaseName(name)
      const known = base.startsWith('@deepseek-ai/') ? runtimeNames.has(base) : (profileNames.has(name) || profileNames.has(base))
      if (!known) problems.push({ preset: preset.patchRowId, kind: 'unknown-module', rowId: row.id, name, line: row.line })
    }
    for (const d of duplicates) problems.push({ preset: preset.patchRowId, kind: 'duplicate-id', id: d.id, lines: d.lines })
    presetSummaries.push({ patchRowId: preset.patchRowId, presetId: preset.presetId, line: preset.line, topLevelCount: preset.topLevelIds.length, allCount: preset.allIds.length, rows: preset.rows.length, duplicates, kind: preset.form })
  }
  const evidence = [
    `检查 preset ${presetSummaries.length} 个：${presetSummaries.map((p) => `${p.patchRowId}(${p.topLevelCount} 顶层/${p.rows.length} 含嵌套)`).join('、')}`,
    ...problems.map((p) => p.kind === 'duplicate-id' ? `✗ ${p.preset}: 插件 id "${p.id}" 重复（第 ${p.lines.join(' / ')} 行）` : `✗ ${p.preset}: 模块 "${p.name}" 解析不到（第 ${p.line} 行，行 id=${p.rowId}）`),
  ]
  const ok = problems.length === 0
  return {
    check: makeCheck('B1.presetRefs', 'preset 内嵌插件行：id 唯一性 / moduleName 可解析', ok ? 'pass' : 'fail',
      ok ? `${presetSummaries.length} 个 preset 内嵌行 id 无重复，moduleName 全部可解析` : `preset 内嵌行有 ${problems.length} 个问题（重复 id / 未知模块）`,
      { evidence, suggestion: ok ? '' : '修正 cordis.patch.yml 中 preset 的 plugins 列表：重复 id 会互相覆盖；不存在的包名需要改成当前安装的包。', data: { presets: presetSummaries, problems } }),
    problems,
    presetSummaries,
  }
}

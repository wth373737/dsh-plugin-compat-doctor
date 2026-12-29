/**
 * B2 — preset 漂移。
 *
 * 对用户在 cordis.patch.yml 里覆盖的每个 preset：
 *   - 官方 shipped preset（运行时 node_modules/@deepseek-ai/dsh-web-app/presets/*.patch.yml）：
 *     顶层插件 id 集合 diff → missing / extra / renamed；再核对同名 id 的 moduleName；
 *   - 自定义 preset（sandbox-mode 的 preset-sandbox、chat-lite 的 preset-chat-zh 等，
 *     不在官方 shipped 集合中）：不要求与官方一致，只列出并依赖 B1.presetRefs 做内部检查。
 */
import { makeCheck } from '../check.js'
import { RENAME_HINTS, dice, packageBaseName } from '../similarity.js'

function pairRenames(missing, extra) {
  const pairs = []
  const usedExtra = new Set()
  const usedMissing = new Set()
  // 1) Casebook 已知改名
  for (const m of missing) {
    for (const [from, to] of Object.entries(RENAME_HINTS)) {
      if (to === m && extra.includes(from) && !usedExtra.has(from)) {
        pairs.push({ from, to: m, basis: 'rename-casebook' })
        usedExtra.add(from); usedMissing.add(m)
        break
      }
    }
  }
  // 2) 剩余项按相似度配对（高分才认）
  for (const m of missing) {
    if (usedMissing.has(m)) continue
    let best = null
    for (const e of extra) {
      if (usedExtra.has(e)) continue
      const score = dice(m, e)
      if (best === null || score > best.score) best = { e, score }
    }
    if (best && best.score >= 0.5) {
      pairs.push({ from: best.e, to: m, basis: 'similar-name', score: Math.round(best.score * 100) / 100 })
      usedExtra.add(best.e); usedMissing.add(m)
    }
  }
  return { pairs, unmatchedExtra: extra.filter((e) => !usedExtra.has(e)), unmatchedMissing: missing.filter((m) => !usedMissing.has(m)) }
}

/**
 * @param userPatchParsed  readPatch(cordis.patch.yml)
 * @param runtimePresets   [{file, patchRowId, presetId, topLevelIds, rows:[{id,name,line}]}]（来自 shipped patch 文件）
 * @param livePresetPatchIds 可选：live Config 里 name=@deepseek-ai/dsh-agent-preset 的 patchId 列表
 */
export function checkPresetDrift({ userPatchParsed, runtimePresets, knownPackages = {}, livePresetPatchIds = [] }) {
  const runtimeNames = new Set((knownPackages.runtime ?? []).map(packageBaseName))
  const profileNames = new Set(knownPackages.profile ?? [])
  const officialByPatchId = new Map((runtimePresets ?? []).map((p) => [p.patchRowId, p]))
  const officialByPresetId = new Map((runtimePresets ?? []).filter((p) => p.presetId).map((p) => [p.presetId, p]))
  const officialPatchIds = new Set((runtimePresets ?? []).map((p) => p.patchRowId))

  const presets = []
  if (userPatchParsed && userPatchParsed.ok) {
    for (const u of userPatchParsed.presets) {
      const official = officialByPatchId.get(u.patchRowId) ?? (u.presetId ? officialByPresetId.get(u.presetId) : undefined)
      const entry = {
        patchRowId: u.patchRowId,
        presetId: u.presetId,
        userLine: u.line,
        kind: official ? 'official-override' : 'custom',
        userTopLevelCount: u.topLevelIds.length,
      }
      if (official) {
        entry.officialFile = official.file ?? null
        entry.officialTopLevelCount = official.topLevelIds.length
        const userSet = new Set(u.topLevelIds)
        const offSet = new Set(official.topLevelIds)
        const missingRaw = official.topLevelIds.filter((id) => !userSet.has(id))
        const extraRaw = u.topLevelIds.filter((id) => !offSet.has(id))
        const { pairs, unmatchedExtra, unmatchedMissing } = pairRenames(missingRaw, extraRaw)
        entry.missing = unmatchedMissing
        entry.extra = unmatchedExtra
        entry.renamed = pairs
        // moduleName 对照（仅双方都有的 id）
        const offRows = new Map((official.rows ?? []).filter((r) => r.depth === 0).map((r) => [r.id, r]))
        const userRows = new Map(u.rows.filter((r) => r.depth === 0).map((r) => [r.id, r]))
        entry.nameDrift = []
        entry.moduleMissing = []
        for (const [id, ur] of userRows) {
          const or = offRows.get(id)
          if (or && or.name !== ur.name) entry.nameDrift.push({ id, user: ur.name, official: or.name })
          const name = ur.name
          if (typeof name !== 'string' || name.startsWith('cordis:')) continue
          const base = packageBaseName(name)
          const known = base.startsWith('@deepseek-ai/') ? runtimeNames.has(base) : (profileNames.has(name) || profileNames.has(base))
          if (!known) entry.moduleMissing.push({ id, name, line: ur.line })
        }
        // 用户多出来的 id 对应的 name 若不存在也记下
        for (const [id, ur] of userRows) {
          if (!offRows.has(id) && typeof ur.name === 'string' && !ur.name.startsWith('cordis:')) {
            const base = packageBaseName(ur.name)
            const known = base.startsWith('@deepseek-ai/') ? runtimeNames.has(base) : (profileNames.has(ur.name) || profileNames.has(base))
            if (!known && !entry.moduleMissing.some((m) => m.id === id)) entry.moduleMissing.push({ id, name: ur.name, line: ur.line })
          }
        }
        const dupIds = []
        const seen = new Set()
        for (const id of u.topLevelIds) { if (seen.has(id)) dupIds.push(id); seen.add(id) }
        entry.duplicateIds = [...new Set(dupIds)]
        entry.aligned = entry.missing.length === 0 && entry.extra.length === 0 && entry.moduleMissing.length === 0 && entry.duplicateIds.length === 0
      } else {
        entry.listed = true
        entry.note = '自定义 preset：不要求与官方 shipped preset 一致；内部引用可解析性由 B1.presetRefs 检查'
      }
      presets.push(entry)
    }
  }

  const officialOverrides = presets.filter((p) => p.kind === 'official-override')
  const drifted = officialOverrides.filter((p) => !p.aligned)
  const custom = presets.filter((p) => p.kind === 'custom')
  const userPatchRowIds = new Set(presets.map((p) => p.patchRowId))
  const liveOnly = (livePresetPatchIds ?? []).filter((id) => !userPatchRowIds.has(id))

  const evidence = []
  for (const p of presets) {
    if (p.kind === 'official-override') {
      const ok = p.aligned
      evidence.push(`${ok ? '✓' : '✗'} ${p.patchRowId}（第 ${p.userLine} 行，官方 ${p.officialFile}）：顶层 ${p.userTopLevelCount} 项 vs 官方 ${p.officialTopLevelCount} 项`
        + `${p.missing.length ? `；缺 [${p.missing.join(', ')}]` : ''}${p.extra.length ? `；多 [${p.extra.join(', ')}]` : ''}`
        + `${p.renamed.length ? `；改名 ${p.renamed.map((r) => `${r.from}→${r.to}(${r.basis}${r.score ? ' ' + r.score : ''})`).join(', ')}` : ''}`
        + `${p.moduleMissing.length ? `；moduleName 不存在: ${p.moduleMissing.map((m) => `${m.id}:${m.name}@L${m.line}`).join(', ')}` : ''}`
        + `${p.duplicateIds.length ? `；重复 id: ${p.duplicateIds.join(', ')}` : ''}`)
      if (p.nameDrift.length > 0) evidence.push(`  · 同名 id 的 moduleName 与官方不同（可能是自定义，不阻断）：${p.nameDrift.map((d) => `${d.id}: 用户=${d.user} 官方=${d.official}`).join('; ')}`)
    } else {
      evidence.push(`• 自定义 ${p.patchRowId}（presetId=${p.presetId ?? '?'}，第 ${p.userLine} 行，顶层 ${p.userTopLevelCount} 项）：不与官方 diff`)
    }
  }
  if (liveOnly.length > 0) evidence.push(`live 中另有未在用户 patch 出现的 preset：${liveOnly.join(', ')}（由插件自带 patch 提供，仅列出）`)
  if (officialOverrides.length === 0) evidence.push('用户 patch 未覆盖任何官方 shipped preset')

  let status, summary
  if (officialOverrides.length === 0) {
    status = 'skip'
    summary = custom.length > 0
      ? `没有需要与官方对齐的官方 preset 覆盖；自定义 preset ${custom.length} 个仅列出（不与官方 diff，内部引用见 B1.presetRefs）`
      : '没有需要与官方对齐的 preset 覆盖'
  } else if (drifted.length > 0) {
    status = 'fail'
    summary = `${drifted.length}/${officialOverrides.length} 个官方 preset 覆盖与 shipped preset 漂移（缺/多/改名/moduleName 不存在）`
  } else {
    status = 'pass'
    summary = `${officialOverrides.length} 个官方 preset 覆盖与 shipped preset 顶层 id 集合一致（${officialOverrides.map((p) => p.patchRowId).join(', ')}）；自定义 preset ${custom.length} 个仅列出`
  }
  const details = drifted.map((p) => ({ preset: p.patchRowId, missing: p.missing, extra: p.extra, renamed: p.renamed, moduleMissing: p.moduleMissing, duplicateIds: p.duplicateIds }))
  return {
    check: makeCheck('B2.presetDrift', '官方 preset 覆盖 ↔ shipped preset 漂移', status, summary, {
      evidence,
      suggestion: drifted.length ? '参照 shipped preset 对齐 cordis.patch.yml：把改名项改成新 id（历史案例 tool-office→tool-document），补上缺失项（如 0.3 新增的 tool-cordis）；保留用户自定义 persona/config。只给建议，不自动修改。' : '',
      data: { presets, official: officialOverrides.map((p) => p.patchRowId), custom: custom.map((p) => p.patchRowId), drifted: details, liveOnly },
    }),
    data: { presets, drifted: details, custom: custom.map((p) => p.patchRowId), officialFiles: [...new Set((runtimePresets ?? []).map((p) => p.file))] },
  }
}

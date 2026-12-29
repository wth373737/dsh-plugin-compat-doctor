/**
 * M4 队列写入 action 层（只写插件自己的 dataDir；原子写 queue.json 并刷新 catalog.json）。
 * 仅做状态记录，不修改任何插件代码/不安装 0.4/不改 profile。
 * ops:
 *   skip           unseen/seen/pending/failed → skipped（若已 skipped 则幂等 unchanged）
 *   unskip         skipped/pending → seen（从待处理队列恢复到候选列表；不会自动弹，但可再次请求适配/跳过）
 *   request-adapt  unseen/seen/skipped/pending/failed → pending + requestedAt（“已加入待适配队列/待引擎执行”，不表示已适配）
 * 所有版本必须是候选（semver > lastAdapted）；整批校验通过才写盘（要么全成功，要么不改状态）。
 *
 * M4 用户留言（v0.2+）：输入还可带 userNotes（{version: string}）与 generalNote（string）；
 * 先全部校验（长度/trim/类型/版本格式）→ 队列动作合法 → 再原子写 queue.json 与 user-notes.json。
 * 留言与状态迁移互不依赖：同一版本即使 skip/request 幂等 unchanged，也可更新留言；留言非法则整次不改任何文件。
 */
import { compareVersions, parseVersion } from '../semver.js'
import { ensureQueueState, saveQueueState, saveCatalog, loadBuiltinKB, loadRegistrySnapshot } from './store.js'
import { transitionVersion, buildVersionView, compactVersionList } from './service.js'
import { validateNotesInput, saveUserNotes, loadUserNotes, buildUserNotesView } from './notes.js'

export const QUEUE_OPS = ['skip', 'unskip', 'request-adapt']

export function compactVersionView(view) {
  return { ...view, versions: compactVersionList(view.versions, view.lastAdapted), allVersionsCount: view.versions.length }
}

function candidateCheck(version, lastAdapted) {
  if (typeof version !== 'string' || parseVersion(version) === null) return `invalid version: ${String(version)}`
  if (compareVersions(version, lastAdapted) <= 0) return `${version} 不高于 lastAdapted(${lastAdapted})，不是候选版本`
  return null
}

/**
 * @param {object} input {dataDir, kb?, registrySnapshot?, runtimeVersion?, op, versions, note?, userNotes?, generalNote?}
 * @returns {{ok:boolean, op?:string, changed?:object[], unchanged?:string[], view?:object, userNotes?:object, error?:string}}
 */
export function applyQueueAction({ dataDir, kb, registrySnapshot, runtimeVersion = null, op, versions, note, userNotes, generalNote } = {}) {
  if (!dataDir) return { ok: false, error: 'dataDir unavailable' }
  // 先校验留言（不写盘）：任何非法都在队列状态改变前拒绝。
  const hasNotes = userNotes !== undefined || generalNote !== undefined
  if (hasNotes) {
    const checked = validateNotesInput({ userNotes, generalNote })
    if (!checked.ok) return { ok: false, error: checked.error }
  }
  if (!QUEUE_OPS.includes(op)) return { ok: false, error: `unknown op: ${String(op)}; allowed: ${QUEUE_OPS.join(', ')}` }
  if (!Array.isArray(versions) || versions.length === 0) return { ok: false, error: 'versions must be a non-empty array' }
  if (versions.length > 64) return { ok: false, error: 'too many versions (max 64)' }
  const uniq = [...new Set(versions)]
  if (uniq.some((v) => typeof v !== 'string')) return { ok: false, error: 'versions must be strings' }
  let state = ensureQueueState(dataDir)
  const lastAdapted = state.lastAdapted ?? '0.3.0-rc.5'
  const nowIso = new Date().toISOString()
  const errors = []
  const changed = []
  const unchanged = []
  let working = state
  for (const v of uniq) {
    const bad = candidateCheck(v, lastAdapted)
    if (bad) { errors.push(bad); continue }
    const cur = working.versions?.[v]?.status ?? 'unknown'
    try {
      if (op === 'skip') {
        if (cur === 'skipped') { unchanged.push(v); continue }
        if (!['unknown', 'seen', 'pending', 'failed'].includes(cur)) { errors.push(`不能跳过 ${v}（当前状态 ${cur}）`); continue }
        working = transitionVersion(working, v, 'skipped', note ? { note } : {})
        changed.push({ version: v, from: cur, to: 'skipped' })
      } else if (op === 'unskip') {
        if (cur === 'seen') { unchanged.push(v); continue }
        if (!['skipped', 'pending'].includes(cur)) { errors.push(`不能撤回请求/重新考虑 ${v}（只有 skipped/pending 可改回 seen，当前 ${cur}）`); continue }
        working = transitionVersion(working, v, 'seen', note ? { note } : {})
        changed.push({ version: v, from: cur, to: 'seen' })
      } else if (op === 'request-adapt') {
        if (cur === 'pending') { unchanged.push(v); continue }
        if (!['unknown', 'seen', 'skipped', 'failed'].includes(cur)) { errors.push(`不能请求适配 ${v}（当前状态 ${cur}）`); continue }
        working = transitionVersion(working, v, 'pending', { requestedAt: nowIso, requestedBy: 'ui-or-tool', ...(note ? { note } : {}) })
        changed.push({ version: v, from: cur, to: 'pending' })
      }
    } catch (error) { errors.push(`${v}: ${String(error?.message ?? error)}`) }
  }
  if (errors.length > 0) return { ok: false, error: errors.join('; '), errors, changed: [], unchanged: [] }
  if (changed.length > 0) { state = saveQueueState(dataDir, working) }
  let noteResult = null
  if (hasNotes) {
    noteResult = saveUserNotes(dataDir, { userNotes, generalNote })
    if (!noteResult.ok) return { ok: false, error: noteResult.error, errors: [noteResult.error], changed: [], unchanged: [] }
  }
  const kb2 = kb ?? loadBuiltinKB()
  const snap = registrySnapshot !== undefined ? registrySnapshot : loadRegistrySnapshot(dataDir)
  const view = buildVersionView({ kb: kb2, registrySnapshot: snap, state, runtimeVersion: runtimeVersion ?? state.currentRuntime ?? null })
  try {
    saveCatalog(dataDir, { schemaVersion: 1, generatedAt: new Date().toISOString(), baseline: view.baseline, lastAdapted: view.lastAdapted, registry: view.registry, summary: view.summary, prompt: view.prompt, versions: view.versions })
  } catch { /* catalog refresh best-effort; queue save already succeeded */ }
  return { ok: true, op, changed, unchanged, ...(noteResult ? { notesChanged: noteResult.changed, clearedNotes: noteResult.cleared } : {}), state: { lastAdapted: state.lastAdapted, baseline: state.baseline, versions: state.versions }, view: compactVersionView(view), userNotes: buildUserNotesView(loadUserNotes(dataDir)) }
}

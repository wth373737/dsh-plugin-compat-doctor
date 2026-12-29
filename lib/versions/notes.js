/**
 * M4 用户留言持久化（只写插件自己的 dataDir：<dataDir>/user-notes.json）。
 *
 * 两种留言：
 *  - general：通用「给 AI 的留言」，不绑定版本；scope='general'
 *  - version：每个版本的 userNote（键为合法 semver 版本字符串，通常来自候选/队列）
 *
 * 这些留言由用户通过弹窗/队列面板的 textarea 输入，保存后经 compat_versions().userNotes
 * 与只读工具 compat_user_notes 返回给模型（AI 可见）；不写真实 profile、不安装插件、不读凭据。
 * 校验：必须是字符串；trim 后最长 MAX_NOTE_LENGTH 个 UTF-16 码元；空串/全空白 = 清除该留言。
 */
import fs from 'node:fs'
import { atomicWriteJson } from './store.js'
import { parseVersion } from '../semver.js'

export const NOTES_SCHEMA = 1
export const MAX_NOTE_LENGTH = 1000
export const NOTES_FILE = 'user-notes.json'
export const AI_VISIBLE_NOTE = '这些是用户通过弹窗/队列写给 AI 的留言。保存在插件数据目录的 user-notes.json，并由 compat_versions 的 userNotes 字段和 compat_user_notes 工具返回给 AI 模型（模型能看到）。'

export function userNotesPath(dataDir) {
  return dataDir ? `${dataDir}/${NOTES_FILE}` : null
}

export function emptyNotes() {
  return { schemaVersion: NOTES_SCHEMA, updatedAt: null, general: null, versions: {} }
}

function normalizeOne(entry) {
  if (!entry || typeof entry !== 'object') return null
  if (typeof entry.note !== 'string') return null
  const note = entry.note.trim()
  if (!note || note.length > MAX_NOTE_LENGTH) return null
  return { note, updatedAt: typeof entry.updatedAt === 'string' ? entry.updatedAt : null }
}

export function normalizeNotes(raw) {
  const out = emptyNotes()
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out
  out.updatedAt = typeof raw.updatedAt === 'string' ? raw.updatedAt : null
  const general = normalizeOne(raw.general)
  if (general) out.general = general
  if (raw.versions && typeof raw.versions === 'object' && !Array.isArray(raw.versions)) {
    for (const [version, entry] of Object.entries(raw.versions)) {
      if (parseVersion(version) === null) continue
      const one = normalizeOne(entry)
      if (one) out.versions[version] = one
    }
  }
  return out
}

/** 读取 user-notes.json（不存在/损坏/被篡改 → 默认空；不写盘）。 */
export function loadUserNotes(dataDir) {
  if (!dataDir) return emptyNotes()
  try {
    if (!fs.existsSync(userNotesPath(dataDir))) return emptyNotes()
    return normalizeNotes(JSON.parse(fs.readFileSync(userNotesPath(dataDir), 'utf8')))
  } catch { return emptyNotes() }
}

/** 校验单个留言值：必须 string → trim → 长度上限。空串合法（清除），返回 value:''。 */
export function validateNoteValue(note, { max = MAX_NOTE_LENGTH, label = 'note' } = {}) {
  if (typeof note !== 'string') return { ok: false, error: `${label} must be a string` }
  const value = note.trim()
  if (value.length > max) return { ok: false, error: `${label} too long: ${value.length} characters after trim (max ${max})` }
  return { ok: true, value }
}

/** 批量输入校验（userNotes 对象 + 可选 generalNote）：全部通过才返回，保证写盘原子。 */
export function validateNotesInput({ userNotes, generalNote, max = MAX_NOTE_LENGTH } = {}) {
  const out = { userNotes: null, generalNote: null }
  if (userNotes !== undefined) {
    if (!userNotes || typeof userNotes !== 'object' || Array.isArray(userNotes)) return { ok: false, error: 'userNotes must be an object mapping version to string' }
    const map = {}
    for (const [version, value] of Object.entries(userNotes)) {
      if (parseVersion(version) === null) return { ok: false, error: `invalid version in userNotes: ${String(version)}` }
      const v = validateNoteValue(value, { max, label: `userNotes["${version}"]` })
      if (!v.ok) return { ok: false, error: v.error }
      map[version] = v.value
    }
    out.userNotes = map
  }
  if (generalNote !== undefined) {
    const g = validateNoteValue(generalNote, { max, label: 'generalNote' })
    if (!g.ok) return { ok: false, error: g.error }
    out.generalNote = g.value
  }
  return { ok: true, ...out }
}

function saveNotes(dataDir, notes, now) {
  if (!dataDir) throw new Error('dataDir unavailable')
  const next = normalizeNotes({ ...notes, updatedAt: now })
  atomicWriteJson(userNotesPath(dataDir), next)
  return next
}

/**
 * 批量保存 per-version userNotes 与/或 generalNote。
 * 全部校验先于写盘：任一非法 → 不改旧文件。空串清除该条；未出现的键保持原值。
 * @returns {{ok:boolean, changed?:boolean, error?:string, notes?:object, updatedAt?:string, cleared?:string[]}}
 */
export function saveUserNotes(dataDir, { userNotes, generalNote, now = new Date().toISOString(), max = MAX_NOTE_LENGTH } = {}) {
  if (!dataDir) return { ok: false, error: 'dataDir unavailable' }
  if (userNotes === undefined && generalNote === undefined) return { ok: false, error: 'nothing to save: provide userNotes and/or generalNote' }
  const checked = validateNotesInput({ userNotes, generalNote, max })
  if (!checked.ok) return checked
  const before = loadUserNotes(dataDir)
  let next = { ...before, versions: { ...before.versions }, general: before.general }
  const cleared = []
  let changed = false
  if (checked.generalNote !== null) {
    if (checked.generalNote === '') {
      if (next.general !== null) { next.general = null; cleared.push('general'); changed = true }
    } else {
      const prev = next.general?.note ?? null
      if (prev !== checked.generalNote) changed = true
      next.general = { note: checked.generalNote, updatedAt: now }
    }
  }
  if (checked.userNotes !== null) {
    for (const [version, value] of Object.entries(checked.userNotes)) {
      if (value === '') {
        if (next.versions[version] !== undefined) { delete next.versions[version]; cleared.push(version); changed = true }
      } else {
        const prev = next.versions[version]?.note ?? null
        if (prev !== value) changed = true
        next.versions[version] = { note: value, updatedAt: now }
      }
    }
  }
  // 即便仅更新时间戳，也只在有输入时保存；写入的 updatedAt 代表最近一次保存。
  const saved = saveNotes(dataDir, next, now)
  return { ok: true, changed, cleared, notes: saved, updatedAt: saved.updatedAt }
}

/**
 * AI/查看用视图：generalNote + versionNotes（version→string）+ notes 列表 + 说明（模型可见）。
 */
export function buildUserNotesView(notesOrRaw, { updatedAt = null } = {}) {
  const notes = normalizeNotes(notesOrRaw)
  const versionNotes = {}
  for (const [version, entry] of Object.entries(notes.versions)) versionNotes[version] = entry.note
  const list = []
  if (notes.general) list.push({ scope: 'general', note: notes.general.note, updatedAt: notes.general.updatedAt ?? null })
  for (const [version, entry] of Object.entries(notes.versions)) list.push({ scope: 'version', version, note: entry.note, updatedAt: entry.updatedAt ?? null })
  return {
    schemaVersion: NOTES_SCHEMA,
    updatedAt: notes.updatedAt ?? updatedAt ?? null,
    generalNote: notes.general?.note ?? '',
    generalUpdatedAt: notes.general?.updatedAt ?? null,
    versionNotes,
    versions: notes.versions,
    notes: list,
    aiVisible: true,
    howAiSeesIt: 'compat_versions 工具返回的 userNotes 字段，以及只读工具 compat_user_notes，都会包含这些留言给 AI 模型。',
    note: AI_VISIBLE_NOTE,
  }
}

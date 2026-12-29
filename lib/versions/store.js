/**
 * M1 版本元数据与队列的持久化层。
 *
 * 只写插件自己的数据目录：$DSH_HOME/dsh-plugin-compat-doctor/versions/
 *   catalog.json            生成好的版本目录视图（事实 + 本地状态的快照）
 *   queue.json              lastAdapted / 每版本状态机（持久队列）
 *   registry-snapshot.json  npm registry 只读扫描缓存（最近一次 refresh 的结果）
 *
 * 写入一律原子：写同目录临时文件 → rename 覆盖；失败不留半截文件。
 * 绝不写真实 profile。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const STATE_SCHEMA = 1
export const DEFAULT_LAST_ADAPTED = '0.3.0-rc.5'
export const QUEUE_STATUSES = Object.freeze(['unknown', 'seen', 'pending', 'adapting', 'adapted', 'skipped', 'failed'])

/** 状态机：允许的显式迁移（unknown 为未落盘的隐式初始态）。 */
export const TRANSITIONS = Object.freeze({
  unknown: ['seen', 'pending', 'skipped', 'adapting'],
  seen: ['pending', 'skipped', 'adapting'],
  pending: ['seen', 'skipped', 'adapting'], // pending 是 skipped/待处理的别名
  skipped: ['seen', 'pending', 'adapting'],
  adapting: ['adapted', 'failed'],
  adapted: [],
  failed: ['pending', 'skipped', 'adapting'],
})

export function versionsDir(dataDir) {
  return path.join(dataDir, 'versions')
}

export function versionPaths(dataDir) {
  const dir = versionsDir(dataDir)
  return {
    dir,
    queue: path.join(dir, 'queue.json'),
    catalog: path.join(dir, 'catalog.json'),
    registrySnapshot: path.join(dir, 'registry-snapshot.json'),
  }
}

export function atomicWriteJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = `${file}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  const body = JSON.stringify(value, null, 2) + '\n'
  try {
    fs.writeFileSync(tmp, body, 'utf8')
    fs.renameSync(tmp, file)
  } catch (error) {
    try { fs.rmSync(tmp, { force: true }) } catch { /* ignore */ }
    throw error
  }
  return file
}

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')) } catch { return null }
}

export function defaultQueueState(now = new Date().toISOString()) {
  return {
    schemaVersion: STATE_SCHEMA,
    baseline: DEFAULT_LAST_ADAPTED,
    lastAdapted: DEFAULT_LAST_ADAPTED,
    currentRuntime: null,
    updatedAt: now,
    versions: {},
  }
}

export function normalizeQueueState(raw, now = new Date().toISOString()) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return defaultQueueState(now)
  const base = defaultQueueState(now)
  const state = {
    schemaVersion: STATE_SCHEMA,
    baseline: typeof raw.baseline === 'string' && raw.baseline ? raw.baseline : base.baseline,
    lastAdapted: typeof raw.lastAdapted === 'string' && raw.lastAdapted ? raw.lastAdapted : base.lastAdapted,
    currentRuntime: typeof raw.currentRuntime === 'string' ? raw.currentRuntime : null,
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : now,
    versions: {},
  }
  if (raw.versions && typeof raw.versions === 'object' && !Array.isArray(raw.versions)) {
    for (const [version, entry] of Object.entries(raw.versions)) {
      if (!entry || typeof entry !== 'object') continue
      const status = QUEUE_STATUSES.includes(entry.status) ? entry.status : 'seen'
      state.versions[version] = { ...entry, version, status }
    }
  }
  return state
}

/** 读取 queue.json（不存在/损坏返回默认状态，不写盘）。 */
export function loadQueueState(dataDir) {
  const raw = dataDir ? readJson(versionPaths(dataDir).queue) : null
  return normalizeQueueState(raw)
}

/** 读取并确保 queue.json 存在（第一次会原子写入默认状态）。 */
export function ensureQueueState(dataDir) {
  if (!dataDir) return defaultQueueState()
  const p = versionPaths(dataDir).queue
  const raw = readJson(p)
  const state = normalizeQueueState(raw)
  if (raw === null || !fs.existsSync(p)) {
    state.updatedAt = new Date().toISOString()
    atomicWriteJson(p, state)
  }
  return state
}

export function saveQueueState(dataDir, state) {
  if (!dataDir) throw new Error('saveQueueState: dataDir required')
  const next = normalizeQueueState({ ...state, updatedAt: new Date().toISOString() })
  atomicWriteJson(versionPaths(dataDir).queue, next)
  return next
}

export function loadRegistrySnapshot(dataDir) {
  return dataDir ? readJson(versionPaths(dataDir).registrySnapshot) : null
}

export function saveRegistrySnapshot(dataDir, snapshot) {
  atomicWriteJson(versionPaths(dataDir).registrySnapshot, snapshot)
  return snapshot
}

export function loadCatalog(dataDir) {
  return dataDir ? readJson(versionPaths(dataDir).catalog) : null
}

export function saveCatalog(dataDir, catalog) {
  atomicWriteJson(versionPaths(dataDir).catalog, catalog)
  return catalog
}

/**
 * 读取插件自带的版本知识库（data/versions/*.json，随包发布）。
 * @returns {{index: object|null, docs: Record<string, object>}}
 */
export function loadBuiltinKB() {
  let dir
  try { dir = fileURLToPath(new URL('../../data/versions/', import.meta.url)) } catch { return { index: null, docs: {} } }
  const index = readJson(path.join(dir, 'index.json'))
  const docs = {}
  if (index && Array.isArray(index.versions)) {
    for (const v of index.versions) {
      if (!v || typeof v.version !== 'string' || typeof v.file !== 'string') continue
      const doc = readJson(path.join(dir, path.basename(v.file)))
      if (doc) docs[v.version] = doc
    }
  }
  return { index, docs }
}

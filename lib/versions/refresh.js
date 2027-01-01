/**
 * M5（0.1.1）：registry 快照节流自动刷新（激活 + 面板刷新共用）。
 *
 * 只写本插件自己的 dataDir：
 *   versions/registry-snapshot.json  probeHostRegistry 成功结果
 *   versions/catalog.json            重建后的版本目录（每次刷新或激活初始化都重算）
 *
 * 约定：
 *   - TTL 默认 6 小时（DEFAULT_REGISTRY_TTL_MS）；fetchedAt 缺失/非法/超过 TTL 视为过期。
 *   - 过期（或 force）才联网；未过期不发请求（激活、打开队列、刷新按钮共用此判断）。
 *   - 网络失败/超时：保留旧 snapshot（不覆盖、不清空），返回 ok:false + error，由调用方写诊断；
 *     调用方仍可用旧 snapshot 构建 catalog（不因联网失败影响插件其它能力）。
 */
import { loadBuiltinKB, ensureQueueState, loadRegistrySnapshot, saveRegistrySnapshot, saveCatalog } from './store.js'
import { buildVersionView } from './service.js'
import { probeHostRegistry } from './registry.js'

export const DEFAULT_REGISTRY_TTL_MS = 6 * 60 * 60 * 1000
export const DEFAULT_REGISTRY_TIMEOUT_MS = 9000
export const REGISTRY_CACHE_BASENAME = 'registry-snapshot.json'

function nowMsOf(now) {
  const value = typeof now === 'function' ? now() : Number(now)
  return Number.isFinite(value) ? value : Date.now()
}

/**
 * 纯函数：判断 registry snapshot 是否过期。
 * fetchedAt 缺失/无法解析 → stale；fetchedAt 在未来（时钟回拨）→ fresh，避免反复联网。
 */
export function registryFreshness(snapshot, { now = Date.now, ttlMs = DEFAULT_REGISTRY_TTL_MS } = {}) {
  const current = nowMsOf(now)
  const fetchedAt = snapshot && typeof snapshot.fetchedAt === 'string' ? snapshot.fetchedAt : null
  const fetchedMs = fetchedAt ? Date.parse(fetchedAt) : NaN
  if (!Number.isFinite(fetchedMs)) return { stale: true, ageMs: null, fetchedAt, ttlMs }
  const ageMs = current - fetchedMs
  const stale = ageMs < 0 ? false : ageMs >= ttlMs
  return { stale, ageMs, fetchedAt, ttlMs }
}

export function isRegistryStale(snapshot, opts = {}) {
  return registryFreshness(snapshot, opts).stale
}

function timeoutError(timeoutMs) {
  return new Error(`registry 查询超时（${timeoutMs}ms）`)
}

/**
 * 仅在过期（或 force）时 probeHostRegistry 一次；有界超时；失败返回旧快照。
 * 不改写传入 snapshot；成功且给了 dataDir 才写 registry-snapshot.json。
 */
export async function refreshRegistryIfStale({
  dataDir = null,
  snapshot,
  now = Date.now,
  ttlMs = DEFAULT_REGISTRY_TTL_MS,
  timeoutMs = DEFAULT_REGISTRY_TIMEOUT_MS,
  force = false,
  fetchImpl = globalThis.fetch,
} = {}) {
  const current = snapshot !== undefined ? snapshot : (dataDir ? loadRegistrySnapshot(dataDir) : null)
  const freshness = registryFreshness(current, { now, ttlMs })
  const safeTimeout = Number.isFinite(Number(timeoutMs)) && Number(timeoutMs) > 0 ? Number(timeoutMs) : DEFAULT_REGISTRY_TIMEOUT_MS
  const safeTtl = Number.isFinite(Number(ttlMs)) && Number(ttlMs) > 0 ? Number(ttlMs) : DEFAULT_REGISTRY_TTL_MS
  const attempted = force === true || freshness.stale
  const base = {
    snapshot: current,
    attempted,
    refreshed: false,
    stale: freshness.stale,
    ok: !attempted,
    error: null,
    ttlMs: safeTtl,
    timeoutMs: safeTimeout,
    ageMs: freshness.ageMs,
    fetchedAt: freshness.fetchedAt,
  }
  if (!attempted) return base

  let timer = null
  try {
    if (typeof fetchImpl !== 'function') throw new Error('fetch unavailable')
    // probeHostRegistry 自己也带 AbortSignal.timeout；再 race 一个定时器，保证注入的 fetchImpl 不响应 signal 时也有界。
    const probe = probeHostRegistry({ fetchImpl, timeoutMs: safeTimeout })
    const timeout = new Promise((_, reject) => { timer = setTimeout(() => reject(timeoutError(safeTimeout)), safeTimeout) })
    const fresh = await Promise.race([probe, timeout])
    if (!fresh || typeof fresh !== 'object' || typeof fresh.fetchedAt !== 'string') throw new Error('registry 返回了无效快照')
    if (dataDir) saveRegistrySnapshot(dataDir, fresh)
    return {
      ...base,
      snapshot: fresh,
      refreshed: true,
      ok: true,
      error: null,
      ageMs: 0,
      fetchedAt: fresh.fetchedAt,
    }
  } catch (error) {
    return { ...base, snapshot: current, refreshed: false, ok: false, error: String(error?.message ?? error) }
  } finally {
    if (timer !== null) clearTimeout(timer)
  }
}

/**
 * 刷新（如过期/force）→ 用得到的 snapshot（新或旧）构建 view → 原子保存 catalog.json。
 * 失败不抛出（fetch/超时由 refreshRegistryIfStale 捕获）；仅 dataDir 缺失/写盘失败会抛出，交给调用方记诊断。
 */
export async function refreshRegistryAndCatalog({
  dataDir,
  kb = loadBuiltinKB(),
  fetchImpl = globalThis.fetch,
  now = Date.now,
  ttlMs = DEFAULT_REGISTRY_TTL_MS,
  timeoutMs = DEFAULT_REGISTRY_TIMEOUT_MS,
  force = false,
  runtimeVersion = null,
} = {}) {
  if (!dataDir) throw new Error('dataDir unavailable')
  const state = ensureQueueState(dataDir)
  const refreshInfo = await refreshRegistryIfStale({ dataDir, now, ttlMs, timeoutMs, force, fetchImpl })
  const view = buildVersionView({ kb, registrySnapshot: refreshInfo.snapshot, state, runtimeVersion })
  const catalog = {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    baseline: view.baseline,
    lastAdapted: view.lastAdapted,
    registry: view.registry,
    summary: view.summary,
    prompt: view.prompt,
    versions: view.versions,
  }
  saveCatalog(dataDir, catalog)
  return { dataDir, state, view, catalog, refreshInfo, registrySnapshot: refreshInfo.snapshot }
}

/** 激活时版本目录初始化：先做节流 registry 检查，再用（新或旧）快照重建并保存 catalog。 */
export async function initializeVersionStoreOnActivate({
  dataDir,
  kb = loadBuiltinKB(),
  fetchImpl = globalThis.fetch,
  now = Date.now,
  ttlMs = DEFAULT_REGISTRY_TTL_MS,
  timeoutMs = DEFAULT_REGISTRY_TIMEOUT_MS,
  force = false,
} = {}) {
  return refreshRegistryAndCatalog({ dataDir, kb, fetchImpl, now, ttlMs, timeoutMs, force, runtimeVersion: null })
}

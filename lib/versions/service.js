/**
 * M1：版本元数据与持久队列的核心逻辑（纯函数 + 可单测）。
 *
 * 口径（leader 2026-12-29 决定）：
 *  - lastAdapted 初始为 0.3.0-rc.5；候选 = 所有已发布版本中 semver > lastAdapted 且未 adapted 的版本。
 *  - 不按通道静默过滤：alpha / rc / stable 全进队列并标注 channel + publishedAt。
 *  - 队列状态：unknown（隐式未见过）→ seen → adapting → adapted | failed；skipped / pending 是待处理队列，
 *    不永久丢弃、不每次启动重复弹同一版本；可随时重新选中。
 *  - 自动弹窗条件：存在 unseen（从未见过）且 > lastAdapted 的候选版本；同一进程只弹一次；
 *    全是 seen/skipped 时不自动弹。弹窗 items 列出所有 > lastAdapted 且未 adapted 的版本（新版本到来时 skipped 一起列出供批量选择）。
 */
import { compareVersions, parseVersion } from '../semver.js'
import { DEFAULT_LAST_ADAPTED, QUEUE_STATUSES, STATE_SCHEMA, TRANSITIONS } from './store.js'

export function channelOf(version) {
  const p = parseVersion(version)
  if (p === null) return 'unknown'
  if (p.prerelease.length === 0) return 'stable'
  if (p.prerelease.includes('alpha')) return 'alpha'
  if (p.prerelease.includes('beta')) return 'beta'
  if (p.prerelease.includes('rc')) return 'rc'
  return 'prerelease'
}

function cmp(a, b) {
  const c = compareVersions(a, b)
  return Number.isNaN(c) ? String(a).localeCompare(String(b)) : c
}

function short(text, n = 180) {
  const s = String(text ?? '').replace(/\s+/gu, ' ').trim()
  return s.length > n ? `${s.slice(0, n - 1)}…` : s
}

/** 合并内置 KB 与 registry 快照 → 版本事实条目（不带队列状态）。 */
export function buildCatalogEntries({ kb, registrySnapshot = null }) {
  const times = registrySnapshot?.times ?? {}
  const byVersion = new Map()
  for (const [ver, doc] of Object.entries(kb?.docs ?? {})) {
    if (parseVersion(ver) === null) continue
    const changes = Array.isArray(doc.importantChanges) ? doc.importantChanges : []
    byVersion.set(ver, {
      version: ver,
      channel: doc.channel ?? channelOf(ver),
      publishedAt: times[ver] ?? doc.publishedAt ?? null,
      source: 'builtin-kb',
      kbAvailable: true,
      baseline: doc.baseline === true,
      summary: doc.summary ?? '',
      counts: doc.counts ?? {},
      importantChanges: changes,
      highlights: changes.slice(0, 4).map((c) => short(c.text ?? c, 150)),
      guideEntryCount: (doc.guideEntries ?? []).length,
      outgoingGuideCount: (doc.outgoingGuideEntries ?? []).length,
      packageDocCount: (doc.packageDocs ?? []).length,
      deprecated: null,
    })
  }
  for (const rv of registrySnapshot?.versions ?? []) {
    const ver = rv?.version
    if (typeof ver !== 'string' || parseVersion(ver) === null) continue
    if (byVersion.has(ver)) {
      const e = byVersion.get(ver)
      if (e.publishedAt === null && rv.publishedAt) e.publishedAt = rv.publishedAt
      if (rv.deprecated) e.deprecated = rv.deprecated
      continue
    }
    byVersion.set(ver, {
      version: ver,
      channel: channelOf(ver),
      publishedAt: rv.publishedAt ?? times[ver] ?? null,
      source: 'registry-metadata',
      kbAvailable: false,
      baseline: false,
      summary: '（仅 registry 元数据；release notes / 升级指南尚未结构化）',
      counts: {},
      importantChanges: [],
      highlights: [],
      guideEntryCount: 0,
      outgoingGuideCount: 0,
      packageDocCount: 0,
      deprecated: rv.deprecated ?? null,
    })
  }
  return [...byVersion.values()].sort((a, b) => cmp(a.version, b.version))
}

/** 给事实条目带上本地队列状态（无记录 = unknown，未见过）。 */
export function decorateWithState(entries, state) {
  return entries.map((e) => {
    const rec = state?.versions?.[e.version]
    let status = rec?.status ?? 'unknown'
    if (e.baseline === true && rec === undefined) status = 'baseline'
    return {
      ...e,
      status,
      statusUpdatedAt: rec?.updatedAt ?? null,
      adaptedAt: rec?.adaptedAt ?? null,
      commit: rec?.commit ?? null,
      evidence: rec?.evidence ?? null,
    }
  })
}

/**
 * 弹窗决策（纯函数）。
 * @param entries 已带 status 的版本条目
 */
export function computePrompt({ entries, state }) {
  const lastAdapted = state?.lastAdapted ?? DEFAULT_LAST_ADAPTED
  const eligible = entries
    .filter((e) => cmp(e.version, lastAdapted) > 0 && e.status !== 'adapted')
    .sort((a, b) => cmp(a.version, b.version))
  const unseen = eligible.filter((e) => e.status === 'unknown')
  return {
    shouldShow: unseen.length > 0,
    lastAdapted,
    newCount: unseen.length,
    skippedCount: eligible.filter((e) => e.status === 'skipped' || e.status === 'pending').length,
    items: eligible.map((e) => ({
      version: e.version,
      channel: e.channel,
      publishedAt: e.publishedAt ?? null,
      status: e.status,
      isNew: e.status === 'unknown',
      highlights: e.highlights ?? [],
      summary: short(e.summary ?? '', 200),
    })),
  }
}

/** 同进程只自动弹一次的门（M4 UI 用；M1 只提供逻辑与测试）。 */
export function createPromptGate() {
  let fired = false
  return {
    evaluate(view) {
      if (fired) return { show: false, reason: 'already-shown-this-process', prompt: view.prompt }
      if (!view.prompt || view.prompt.shouldShow !== true) return { show: false, reason: 'no-unseen-candidates', prompt: view.prompt }
      fired = true
      return { show: true, reason: 'unseen-candidates', prompt: view.prompt }
    },
    reset() { fired = false },
    get fired() { return fired },
  }
}

/**
 * 队列状态迁移（纯函数；返回新 state，不改入参）。非法迁移抛错。
 * extra 可带 {commit, evidence, note, adaptedAt, lastAdapted}。
 */
export function transitionVersion(state, version, to, extra = {}) {
  if (!QUEUE_STATUSES.includes(to)) throw new Error(`invalid queue status: ${to}`)
  if (parseVersion(version) === null) throw new Error(`invalid version: ${version}`)
  const current = state?.versions?.[version]?.status ?? 'unknown'
  const allowed = TRANSITIONS[current] ?? []
  if (!allowed.includes(to)) throw new Error(`invalid transition for ${version}: ${current} → ${to}`)
  const now = new Date().toISOString()
  const prev = state?.versions?.[version] ?? { version }
  const record = {
    ...prev,
    ...extra,
    version,
    status: to,
    firstSeenAt: prev.firstSeenAt ?? now,
    updatedAt: now,
    ...(to === 'adapted' ? { adaptedAt: extra.adaptedAt ?? now } : {}),
  }
  delete record.lastAdapted
  const next = { ...state, updatedAt: now, versions: { ...(state?.versions ?? {}), [version]: record } }
  if (to === 'adapted' && typeof extra.lastAdapted === 'string' && cmp(extra.lastAdapted, state?.lastAdapted ?? DEFAULT_LAST_ADAPTED) > 0) {
    next.lastAdapted = extra.lastAdapted
  }
  return next
}

/** 构建 compat_versions 工具返回的视图（纯函数）。 */
export function buildVersionView({ kb, registrySnapshot = null, state, registryInfo = null, runtimeVersion = null, now = new Date().toISOString() }) {
  const entries = buildCatalogEntries({ kb, registrySnapshot })
  const decorated = decorateWithState(entries, state)
  const prompt = computePrompt({ entries: decorated, state })
  const lastAdapted = state?.lastAdapted ?? DEFAULT_LAST_ADAPTED
  // 候选 = semver > lastAdapted 且未 adapted（leader 口径；adapted 的不再算候选）
  const candidates = decorated.filter((e) => cmp(e.version, lastAdapted) > 0 && e.status !== 'adapted')
  const summary = {
    catalogTotal: decorated.length,
    candidateCount: candidates.length,
    unseen: candidates.filter((v) => v.status === 'unknown').length,
    seen: candidates.filter((v) => v.status === 'seen').length,
    skipped: candidates.filter((v) => v.status === 'skipped' || v.status === 'pending').length,
    adapting: candidates.filter((v) => v.status === 'adapting').length,
    adapted: decorated.filter((v) => v.status === 'adapted').length,
    failed: candidates.filter((v) => v.status === 'failed').length,
    kbStructured: decorated.filter((v) => v.kbAvailable).length,
    registryOnly: decorated.filter((v) => !v.kbAvailable).length,
  }
  const versions = decorated.map((v) => ({
    version: v.version,
    channel: v.channel,
    publishedAt: v.publishedAt ?? null,
    source: v.source,
    kbAvailable: v.kbAvailable,
    baseline: v.baseline === true,
    status: v.status,
    adaptedAt: v.adaptedAt ?? null,
    commit: v.commit ?? null,
    counts: v.counts,
    importantChangesCount: (v.importantChanges ?? []).length,
    guideEntryCount: v.guideEntryCount,
    outgoingGuideCount: v.outgoingGuideCount,
    packageDocCount: v.packageDocCount,
    highlights: v.highlights,
    summary: short(v.summary ?? '', 240),
    deprecated: v.deprecated ?? null,
  }))
  return {
    schemaVersion: STATE_SCHEMA,
    generatedAt: now,
    baseline: state?.baseline ?? DEFAULT_LAST_ADAPTED,
    lastAdapted,
    runtimeVersion: runtimeVersion ?? state?.currentRuntime ?? null,
    registry: registrySnapshot
      ? { fetchedAt: registrySnapshot.fetchedAt ?? null, source: registrySnapshot.source ?? null, latest: registrySnapshot.latest ?? null, next: registrySnapshot.next ?? null, distTags: registrySnapshot.distTags ?? {} }
      : (registryInfo ?? null),
    summary,
    prompt,
    versions,
  }
}

/**
 * 工具输出用的紧凑列表：只保留 baseline + 候选（semver >= lastAdapted）+ 已 adapted 的记录；
 * 其余低于基线的历史版本仍完整保存在 catalog.json 中（allVersionsCount 告知总数），避免几十个旧版本淹没输出。
 */
export function compactVersionList(versions, lastAdapted) {
  return versions.filter((v) => v.baseline === true || cmp(v.version, lastAdapted) >= 0 || v.status === 'adapted')
}

/** 单版本详情（不含 guideZh 全文，避免工具输出爆炸；给节选/链接/出处/affects）。 */
export function findVersionDetail({ kb, registrySnapshot = null, state, version }) {
  const doc = kb?.docs?.[version]
  if (!doc) {
    const entries = buildCatalogEntries({ kb, registrySnapshot })
    const e = decorateWithState(entries, state).find((x) => x.version === version)
    if (!e) return null
    return { ...e, kbAvailable: false }
  }
  const base = decorateWithState(buildCatalogEntries({ kb: { docs: { [version]: doc } }, registrySnapshot }), state)[0]
  const slimGuide = (g) => ({
    id: g.id, scopeVersion: g.scopeVersion, item: g.item, summaryZh: g.summaryZh, affects: g.affects, links: g.links, source: g.source,
    guideZhExcerpt: short(String(g.guideZh ?? '').replace(/\s+/gu, ' ').trim(), 500),
  })
  return {
    ...base,
    summary: doc.summary ?? '',
    counts: doc.counts ?? {},
    sections: (doc.sections ?? []).map((s) => ({ key: s.key, titleZh: s.titleZh, items: s.items.map((i) => i.text) })),
    importantChanges: doc.importantChanges ?? [],
    guideEntries: (doc.guideEntries ?? []).map(slimGuide),
    outgoingGuideEntries: (doc.outgoingGuideEntries ?? []).map(slimGuide),
    packageDocs: doc.packageDocs ?? [],
    notes: doc.notes ?? [],
    sources: doc.sources ?? [],
  }
}

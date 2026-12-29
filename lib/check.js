/** 检查项原子结构与状态聚合。 */
export const STATUSES = ['pass', 'warn', 'fail', 'skip', 'unknown']

export function makeCheck(id, title, status, summary, extra = {}) {
  return {
    id,
    title,
    status: STATUSES.includes(status) ? status : 'unknown',
    summary: String(summary ?? ''),
    evidence: Array.isArray(extra.evidence) ? extra.evidence : extra.evidence ? [extra.evidence] : [],
    suggestion: extra.suggestion ?? '',
    ...(extra.data !== undefined ? { data: extra.data } : {}),
  }
}

const RANK = { fail: 4, warn: 3, unknown: 2, pass: 1, skip: 0 }

export function worstStatus(statuses) {
  let best = 'skip'
  for (const s of statuses) {
    if ((RANK[s] ?? 0) > (RANK[best] ?? 0)) best = s
  }
  return best
}

export function tally(checks) {
  const counts = { pass: 0, warn: 0, fail: 0, skip: 0, unknown: 0 }
  for (const c of checks) counts[c.status] = (counts[c.status] ?? 0) + 1
  return counts
}

export function overallStatus(checks) {
  if (checks.some((c) => c.status === 'fail')) return 'fail'
  if (checks.some((c) => c.status === 'warn')) return 'warn'
  if (checks.some((c) => c.status === 'unknown')) return 'unknown'
  return 'pass'
}

/** 非阻塞的 warn/unknown 简表（用于 Markdown）。 */
export function brief(check) {
  return { id: check.id, title: check.title, status: check.status, summary: check.summary }
}

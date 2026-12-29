/** 名称相似度与 Casebook 改名表（用于给陈旧 id / 包名找候选）。 */

export const RENAME_HINTS = Object.freeze({
  'dsh-win-bash': 'web-ui-win-bash',
  'web-ui-remote-web-ui': 'web-ui-remote-bridge',
  'dsh-remote-web-ui': 'dsh-remote-bridge',
  '@linxin666/dsh-remote-web-ui': '@linxin666/dsh-remote-bridge',
  'tool-office': 'tool-document',
  '@deepseek-ai/dsh-tool-office': '@deepseek-ai/dsh-tool-document',
  'dsh-tool-office': 'dsh-tool-document',
  cordis_inspect_query: 'cordis_inspect',
  cordis_inspect_create: 'cordis_inspect',
  cordis_inspect_update: 'cordis_inspect',
  cordis_inspect_delete: 'cordis_inspect',
})

function bigrams(text) {
  const s = String(text)
  const out = []
  for (let i = 0; i < s.length - 1; i++) out.push(s.slice(i, i + 2))
  return out
}

/** Sørensen–Dice 双字母组相似度（0..1）。 */
export function dice(a, b) {
  const x = bigrams(a)
  const y = bigrams(b)
  if (x.length === 0 || y.length === 0) return 0
  const counts = new Map()
  for (const g of x) counts.set(g, (counts.get(g) ?? 0) + 1)
  let overlap = 0
  for (const g of y) {
    const n = counts.get(g) ?? 0
    if (n > 0) { overlap++; counts.set(g, n - 1) }
  }
  return (2 * overlap) / (x.length + y.length)
}

/** 在候选池里找最相似的若干项。返回 [{value, score}] 按分数降序。 */
export function topSimilar(query, pool, { limit = 3, min = 0.34, exclude = [] } = {}) {
  const ex = new Set(exclude)
  const scored = []
  for (const value of new Set(pool)) {
    if (typeof value !== 'string' || ex.has(value) || value === query) continue
    const score = dice(query, value)
    if (score >= min) scored.push({ value, score })
  }
  scored.sort((a, b) => b.score - a.score || a.value.localeCompare(b.value))
  return scored.slice(0, limit)
}

/** 取模块名的包名部分：`@deepseek-ai/dsh-plugin-manager/tools` → `@deepseek-ai/dsh-plugin-manager`。 */
export function packageBaseName(moduleName) {
  if (typeof moduleName !== 'string' || moduleName.length === 0) return ''
  if (moduleName.startsWith('@')) {
    const parts = moduleName.split('/')
    return parts.length >= 2 ? parts.slice(0, 2).join('/') : moduleName
  }
  return moduleName.split('/')[0]
}

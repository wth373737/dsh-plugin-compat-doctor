/**
 * 最小但严格的 SemVer / range 实现（零依赖）。
 *
 * 为什么要自己写：本插件零运行时依赖，而 engines.dsh 的判定必须与
 * node-semver（DSH 版本门所用）一致，尤其是 prerelease 规则：
 *   - 带 prerelease 的版本，只有在同一 comparator set 中存在
 *     「同一 major.minor.patch 且自身带 prerelease」的 comparator 时才可能满足；
 *   - 例如 `>=0.3.0-rc.5 <0.4.0-0` 接受 0.3.0-rc.5；
 *     `^0.3.0` 不接受 0.3.0-rc.5；`^0.2.0-rc.1` 不接受 0.3.0-rc.5。
 *
 * 支持：精确版本、=、>、>=、<、<=、^、~、x-range / 部分版本、*、||、连字符范围。
 */

const NUM = /^(0|[1-9]\d*)$/u

export function parseVersion(input) {
  if (typeof input !== 'string') return null
  let text = input.trim()
  if (text.startsWith('v') || text.startsWith('=')) text = text.slice(1).trim()
  const m = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/u.exec(text)
  if (!m) return null
  const [, ma, mi, pa, pre] = m
  if (!NUM.test(ma) || !NUM.test(mi) || !NUM.test(pa)) return null
  const prerelease = pre === undefined ? [] : pre.split('.')
  for (const part of prerelease) {
    if (part.length === 0) return null
    if (/^\d+$/u.test(part) && !NUM.test(part)) return null
  }
  return {
    raw: input,
    major: Number(ma),
    minor: Number(mi),
    patch: Number(pa),
    prerelease,
  }
}

function compareIdentifiers(a, b) {
  const an = /^\d+$/u.test(a)
  const bn = /^\d+$/u.test(b)
  if (an && bn) return Number(a) - Number(b)
  if (an) return -1
  if (bn) return 1
  return a < b ? -1 : a > b ? 1 : 0
}

export function compareParsed(a, b) {
  if (a.major !== b.major) return a.major - b.major
  if (a.minor !== b.minor) return a.minor - b.minor
  if (a.patch !== b.patch) return a.patch - b.patch
  const ap = a.prerelease
  const bp = b.prerelease
  if (ap.length === 0 && bp.length === 0) return 0
  if (ap.length === 0) return 1
  if (bp.length === 0) return -1
  const len = Math.max(ap.length, bp.length)
  for (let i = 0; i < len; i++) {
    if (i >= ap.length) return -1
    if (i >= bp.length) return 1
    const c = compareIdentifiers(ap[i], bp[i])
    if (c !== 0) return c
  }
  return 0
}

export function compareVersions(a, b) {
  const pa = parseVersion(a)
  const pb = parseVersion(b)
  if (pa === null || pb === null) return NaN
  return compareParsed(pa, pb)
}

function isX(part) {
  return part === undefined || part === '' || part === 'x' || part === 'X' || part === '*'
}

/** 把一个部分版本（可带 x）解析为数字数组 + prerelease。 */
function partial(text) {
  // text like 1, 1.2, 1.2.3, 1.2.3-rc.1, 1.x, *
  let core = text
  let pre = []
  const dash = text.indexOf('-')
  if (dash >= 0) {
    core = text.slice(0, dash)
    const rawPre = text.slice(dash + 1)
    if (rawPre.length > 0) {
      pre = rawPre.split('.')
      if (pre.some((p) => p.length === 0 || !/^[0-9A-Za-z.-]+$/u.test(p))) return null
      if (pre.some((p) => /^\d+$/u.test(p) && !NUM.test(p))) return null
    }
  }
  if (core === '*' || core === 'x' || core === 'X' || core === '') {
    return { major: null, minor: null, patch: null, prerelease: [], partial: true }
  }
  const parts = core.split('.')
  if (parts.length > 3) return null
  const nums = []
  let wildcardAt = -1
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i]
    if (isX(p)) {
      if (wildcardAt < 0) wildcardAt = i
      nums.push(null)
    } else {
      if (!NUM.test(p)) return null
      if (wildcardAt >= 0) return null
      nums.push(Number(p))
    }
  }
  const major = nums[0] ?? null
  const minor = nums[1] ?? null
  const patch = nums[2] ?? null
  if (pre.length > 0 && (major === null || minor === null || patch === null)) return null
  return { major, minor, patch, prerelease: pre, partial: parts.length < 3 }
}

function ver(major, minor, patch, prerelease = []) {
  return { major, minor, patch, prerelease }
}

function cmp(op, version) {
  return { op, version }
}

/** 把一个 token（已去空白）展开为 comparator 列表；无法解析返回 null。 */
function expandToken(token) {
  if (token === '' || token === '*' || token === 'x' || token === 'X') {
    return [cmp('*', null)]
  }
  // caret
  let m = /^\^(.*)$/u.exec(token)
  if (m) {
    const p = partial(m[1])
    if (p === null) return null
    const { major, minor, patch } = p
    if (major === null) return [cmp('*', null)]
    if (minor === null) return [cmp('>=', ver(major, 0, 0)), cmp('<', ver(major + 1, 0, 0, [0]))]
    if (patch === null) {
      const upper = major === 0 ? ver(0, minor + 1, 0, [0]) : ver(major + 1, 0, 0, [0])
      return [cmp('>=', ver(major, minor, 0)), cmp('<', upper)]
    }
    let upper
    if (major > 0) upper = ver(major + 1, 0, 0, [0])
    else if (minor > 0) upper = ver(0, minor + 1, 0, [0])
    else upper = ver(0, 0, patch + 1, [0])
    return [cmp('>=', ver(major, minor, patch, p.prerelease)), cmp('<', upper)]
  }
  // tilde ( ~ or ~> )
  m = /^~>?(.*)$/u.exec(token)
  if (m) {
    const p = partial(m[1])
    if (p === null) return null
    const { major, minor, patch } = p
    if (major === null) return [cmp('*', null)]
    if (minor === null) return [cmp('>=', ver(major, 0, 0)), cmp('<', ver(major + 1, 0, 0, [0]))]
    if (patch === null) return [cmp('>=', ver(major, minor, 0)), cmp('<', ver(major, minor + 1, 0, [0]))]
    return [cmp('>=', ver(major, minor, patch, p.prerelease)), cmp('<', ver(major, minor + 1, 0, [0]))]
  }
  // operators
  m = /^(>=|<=|>|<|=)(.*)$/u.exec(token)
  if (m) {
    const op = m[1]
    const raw = m[2]
    if (raw === '' || raw === '*' || raw === 'x' || raw === 'X') {
      if (op === '>' || op === '<') return [cmp('<', ver(0, 0, 0, [0]))]
      return [cmp('*', null)]
    }
    const p = partial(raw)
    if (p === null) return null
    const { major, minor, patch } = p
    if (major === null) {
      if (op === '>' || op === '<') return [cmp('<', ver(0, 0, 0, [0]))]
      return [cmp('*', null)]
    }
    if (minor === null) {
      // 0.x → treat as 0.0.0 .. 1.0.0 boundaries per node-semver
      if (op === '>=') return [cmp('>=', ver(major, 0, 0))]
      if (op === '>') return [cmp('>=', ver(major + 1, 0, 0))]
      if (op === '<=') return [cmp('<', ver(major + 1, 0, 0, [0]))]
      if (op === '<') return [cmp('<', ver(major, 0, 0, [0]))]
      return [cmp('>=', ver(major, 0, 0)), cmp('<', ver(major + 1, 0, 0, [0]))]
    }
    if (patch === null) {
      if (op === '>=') return [cmp('>=', ver(major, minor, 0))]
      if (op === '>') return [cmp('>=', ver(major, minor + 1, 0))]
      if (op === '<=') return [cmp('<', ver(major, minor + 1, 0, [0]))]
      if (op === '<') return [cmp('<', ver(major, minor, 0, [0]))]
      return [cmp('>=', ver(major, minor, 0)), cmp('<', ver(major, minor + 1, 0, [0]))]
    }
    if (op === '=') return [cmp('=', ver(major, minor, patch, p.prerelease))]
    return [cmp(op, ver(major, minor, patch, p.prerelease))]
  }
  // bare version / partial
  const p = partial(token)
  if (p === null) return null
  const { major, minor, patch } = p
  if (major === null) return [cmp('*', null)]
  if (minor === null) return [cmp('>=', ver(major, 0, 0)), cmp('<', ver(major + 1, 0, 0, [0]))]
  if (patch === null) return [cmp('>=', ver(major, minor, 0)), cmp('<', ver(major, minor + 1, 0, [0]))]
  return [cmp('=', ver(major, minor, patch, p.prerelease))]
}

/** 解析 range → comparator sets；非法返回 null。 */
export function parseRange(range) {
  if (typeof range !== 'string') return null
  const trimmed = range.trim()
  if (trimmed === '') return [[cmp('*', null)]]
  const sets = []
  for (const rawSet of trimmed.split('||')) {
    let text = rawSet.trim()
    if (text === '') {
      sets.push([cmp('*', null)])
      continue
    }
    // hyphen range: A - B
    const hyphen = /^(\S+)\s+-\s+(\S+)$/u.exec(text)
    if (hyphen) {
      const lo = partial(hyphen[1])
      const hi = partial(hyphen[2])
      if (lo === null || hi === null) return null
      const out = []
      if (lo.major !== null) {
        out.push(cmp('>=', ver(lo.major, lo.minor ?? 0, lo.patch ?? 0, lo.prerelease)))
      }
      if (hi.major !== null) {
        if (hi.minor === null) out.push(cmp('<', ver(hi.major + 1, 0, 0, [0])))
        else if (hi.patch === null) out.push(cmp('<', ver(hi.major, hi.minor + 1, 0, [0])))
        else out.push(cmp('<=', ver(hi.major, hi.minor, hi.patch, hi.prerelease)))
      }
      sets.push(out.length ? out : [cmp('*', null)])
      continue
    }
    // allow ", " separators as AND
    text = text.replace(/,/gu, ' ')
    const tokens = text.split(/\s+/u).filter((t) => t.length > 0)
    // merge operator tokens separated from version (">= 1.2.3") — rarely used
    const merged = []
    for (let i = 0; i < tokens.length; i++) {
      const t = tokens[i]
      if (/^(>=|<=|>|<|=|\^|~>?)$/u.test(t) && i + 1 < tokens.length) {
        merged.push(t + tokens[i + 1])
        i++
      } else merged.push(t)
    }
    const set = []
    for (const token of merged) {
      const expanded = expandToken(token)
      if (expanded === null) return null
      set.push(...expanded)
    }
    sets.push(set)
  }
  return sets
}

function testComparator(version, comparator) {
  if (comparator.op === '*') return true
  const c = compareParsed(version, comparator.version)
  switch (comparator.op) {
    case '=': return c === 0
    case '>': return c > 0
    case '>=': return c >= 0
    case '<': return c < 0
    case '<=': return c <= 0
    default: return false
  }
}

/**
 * 版本是否满足 range。
 * options.includePrerelease=false（默认）：node-semver 默认语义（带 prerelease 的版本需要有同 tuple 的 prerelease comparator）。
 * options.includePrerelease=true： prerelease 参与所有范围比较 —— **DSH 运行时的版本门就是这样做**：
 *   dsh-app-boot `semver.satisfies(runtimeVersion, range, { includePrerelease: true })`。
 * 非法 range → false。
 */
export function satisfies(versionInput, range, options = {}) {
  const includePrerelease = options?.includePrerelease === true
  const version = typeof versionInput === 'string' ? parseVersion(versionInput) : versionInput
  if (version === null) return false
  if (typeof range !== 'string') return false
  const sets = parseRange(range)
  if (sets === null) return false
  for (const set of sets) {
    let ok = true
    for (const comparator of set) {
      if (!testComparator(version, comparator)) { ok = false; break }
    }
    if (!ok) continue
    if (!includePrerelease && version.prerelease.length > 0) {
      // prerelease 例外：同 tuple 的 comparator 带 prerelease
      const tuplePrerelease = set.some((c) => c.version !== null && c.version.prerelease.length > 0
        && c.version.major === version.major && c.version.minor === version.minor && c.version.patch === version.patch)
      if (!tuplePrerelease) continue
    }
    return true
  }
  return false
}

export function validRange(range) {
  return parseRange(range) !== null
}

export function isExactVersion(input) {
  return typeof input === 'string' && parseVersion(input) !== null
}

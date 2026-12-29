/**
 * B5 — 路由 / 鉴权 / 兼容语义。
 *
 * 0.3.0 起，插件通过 ctx.webServer.register 注册的 HTTP 路由位于浏览器信任栅栏之后：
 * 无 cookie → 401；带 cookie → 到达插件（插件自己的 JSON 或它自己的 404/405）。
 * 本模块：
 *   1. probeRoutes(): 无凭据 GET（不跟随重定向），记录 status / content-type；
 *      另探一个必然不存在的对照路径，期望 404，以区分「401 栅栏」与「路径不存在」。
 *   2. checkRoutes(): 按运行时版本给出 pass/fail/warn/unknown。
 *   3. checkAuthDocClaims(): 插件文档里「无需鉴权」之类口径与 0.3+ 语义冲突 → warn。
 *
 * 带 cookie 的探测需要浏览器会话凭据，本插件（在真实运行 profile 内）不读取 cookie；
 * 带凭据路径由隔离探针脚本完成，报告里如实标 not-run / 由探针另行验证。
 */
import { makeCheck } from '../check.js'
import { parseVersion, compareParsed } from '../semver.js'

export const BUILTIN_ROUTES = Object.freeze([
  { path: '/compat-doctor/api', plugin: '@local/dsh-plugin-compat-doctor', self: true, evidence: '本插件注册的只读路由' },
  { path: '/context-layers/api', plugin: 'dsh-plugin-context-layers', evidence: 'runbook §7 / probes results-030rc1' },
  { path: '/prompt-studio/api', plugin: '@local/dsh-prompt-studio', evidence: 'index.js 中 webServer.register 的字面量 path' },
  { path: '/chat-export/api', plugin: 'dsh-plugin-chat-export', evidence: 'index.js 中 webServer.register 的字面量 path' },
  { path: '/preset-switch/api', plugin: 'dsh-preset-switcher', evidence: 'probes results-030rc1' },
])

/** 从插件源码中发现字面量注册的 path（补充 builtin 表）。 */
export function discoverLiteralRoutes(source) {
  if (typeof source !== 'string') return []
  const found = []
  const re = /webServer\.register\(\s*\{[\s\S]{0,400}?path:\s*['"]([^'"]+)['"]/gu
  for (const m of source.matchAll(re)) found.push(m[1])
  return [...new Set(found)]
}

export function authFenceExpected(runtimeVersion) {
  const v = parseVersion(runtimeVersion)
  if (v === null) return null
  // 0.3.0-0 起（含 prerelease）需要鉴权栅栏
  return compareParsed(v, { major: 0, minor: 3, patch: 0, prerelease: ['0'] }) >= 0
}

/**
 * @param baseUrl  http://127.0.0.1:<port>
 * @param routes   [{path, plugin, self?, evidence?}]
 * @param fetchImpl 可注入（测试）
 */
export async function probeRoutes({ baseUrl, routes, timeoutMs = 4000, fetchImpl = globalThis.fetch, fetchHeaders = undefined }) {
  const out = []
  const controlPath = `/__compat_doctor_control_${Date.now().toString(36)}__/nope`
  async function one(path) {
    const url = new URL(path, baseUrl).toString()
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    try {
      const res = await fetchImpl(url, { method: 'GET', redirect: 'manual', signal: controller.signal, ...(fetchHeaders ? { headers: fetchHeaders } : {}) })
      let bodyLength = null
      try { bodyLength = res.headers.get('content-length') } catch { /* ignore */ }
      return { url, status: res.status, contentType: res.headers.get('content-type') ?? null, contentLength: bodyLength, location: res.headers.get('location') ?? null }
    } catch (error) {
      return { url, error: String(error?.name === 'AbortError' ? `timeout after ${timeoutMs}ms` : error?.message ?? error) }
    } finally {
      clearTimeout(timer)
    }
  }
  const control = await one(controlPath)
  for (const route of routes) {
    const res = await one(route.path)
    out.push({ path: route.path, plugin: route.plugin, self: route.self === true, evidence: route.evidence ?? null, ...res })
  }
  return { probedAt: new Date().toISOString(), baseUrl, control: { path: controlPath, ...control }, routes: out }
}

export function checkRoutes({ runtimeVersion, probe, notRunReason = null }) {
  const fence = authFenceExpected(runtimeVersion)
  if (!probe) {
    const why = notRunReason ?? '未执行 HTTP 探测（无 baseUrl 或快照模式）'
    return makeCheck('B5.routes', '插件路由鉴权语义（无 cookie 期望 401）', 'skip', `未做路由探测：${why}`, {
      evidence: [why, '带凭据（cookie）的验证不在插件内进行：插件不读取浏览器 cookie，由隔离探针脚本另行验证'],
      data: { probed: false, expectedNoCookie: fence ? 401 : null, withCookie: { status: 'not-run' }, notRunReason: why },
    })
  }
  const routes = probe.routes.map((r) => {
    let pass = false
    let expected
    if (fence === true) {
      expected = 401
      pass = r.status === 401
    } else if (fence === false) {
      expected = '非401（0.2.x 无栅栏）'
      pass = typeof r.status === 'number' && r.status !== 401
    } else {
      expected = 'unknown（运行时版本不可判定）'
      pass = false
    }
    return { ...r, expectedNoCookie: expected, pass, withCookie: { status: 'not-run', reason: '插件内不读取 cookie；由隔离探针/人工验证' } }
  })
  const controlOk = probe.control?.status === 404
  const failed = routes.filter((r) => r.pass === false)
  const evidence = []
  evidence.push(`无凭据 GET（不跟随重定向），运行时 ${runtimeVersion}：${fence ? '0.3+ 期望所有插件路由 401' : fence === false ? '0.2.x 期望非 401' : '版本不可判定'}`)
  for (const r of routes) evidence.push(`${r.pass ? '✓' : '✗'} ${r.path}（${r.plugin}）：status=${r.status ?? 'ERR'} content-type=${r.contentType ?? '(none)'}${r.error ? ` error=${r.error}` : ''}`)
  evidence.push(`${controlOk ? '✓' : '✗'} 对照未知路径 ${probe.control?.path}：status=${probe.control?.status ?? probe.control?.error}（期望 404，证明 401 是栅栏而不是路径不存在）`)
  evidence.push('带 cookie 的探测：not-run（插件不读取浏览器 cookie；由隔离探针脚本另行验证，见 docs/PROBE-EVIDENCE）')

  let status
  let summary
  if (routes.length === 0) {
    status = 'skip'; summary = '没有需要探测的已知插件路由'
  } else if (failed.length > 0) {
    status = 'fail'; summary = `${failed.length}/${routes.length} 个插件路由的无凭据响应不符合预期（期望 ${fence ? '401' : '非 401'}）`
  } else if (!controlOk) {
    status = 'warn'; summary = `路由无凭据均为 401，但对照未知路径返回 ${probe.control?.status ?? 'ERR'} 而非 404（鉴权栅栏语义需人工复核）`
  } else {
    status = 'pass'; summary = `${routes.length} 个插件路由无凭据全部返回 401，对照未知路径返回 404；带 cookie 的行为未在插件内验证`
  }
  return makeCheck('B5.routes', '插件路由鉴权语义（无 cookie 期望 401）', status, summary, {
    evidence,
    suggestion: failed.length ? '0.3+ 中路由不在栅栏后或路径已失效。若返回 200，说明路由可能绕过浏览器信任栅栏（严重）；若返回 404，可能路由前缀/插件状态变化。请对照插件源码与 README。带凭据应到达插件自己的 JSON/404。' : '',
    data: { probed: true, baseUrl: probe.baseUrl, probedAt: probe.probedAt, expectedNoCookie: fence ? 401 : fence === false ? 'non-401' : null, control: probe.control, routes, withCookie: { status: 'not-run', reason: '插件内不读取 cookie；由隔离探针脚本/人工验证' } },
  })
}

const STALE_AUTH_PATTERNS = [
  { re: /无需鉴权|不需要鉴权|免鉴权|无需认证|不需要认证|免认证/u, label: '声明无需鉴权' },
  { re: /unauthenticated|without\s+auth(?:entication)?|no\s+auth(?:entication)?\s+(?:is\s+)?required|does\s+not\s+require\s+auth/iu, label: 'claims unauthenticated' },
]

/**
 * @param docs [{plugin, file, text}]
 */
export function checkAuthDocClaims({ docs, runtimeVersion }) {
  const fence = authFenceExpected(runtimeVersion)
  const available = (docs ?? []).filter((d) => typeof d.text === 'string' && d.text.length > 0)
  if (available.length === 0) {
    return makeCheck('B5.authDocs', '文档里的接口可达性口径 ↔ 0.3+ 鉴权语义', 'skip', '未读取到已安装插件的 README/文档，无法检查口径', { evidence: [] })
  }
  const stale = []
  let mentions401 = 0
  for (const doc of available) {
    const lines = doc.text.split(/\r?\n/u)
    lines.forEach((line, i) => {
      if (/401/u.test(line)) mentions401++
      for (const p of STALE_AUTH_PATTERNS) {
        if (p.re.test(line) && !/401|栅栏|cookie|凭据|鉴权/u.test(line.replace(p.re, ''))) {
          stale.push({ plugin: doc.plugin, file: doc.file, line: i + 1, text: line.trim().slice(0, 240), label: p.label })
          break
        }
      }
    })
  }
  const evidence = [`扫描 ${available.length} 份插件文档；提到 401 的行 ${mentions401} 处；疑似过时口径 ${stale.length} 处`, ...stale.map((s) => `! ${s.plugin} ${s.file}:${s.line}（${s.label}）：${s.text}`)]
  if (fence === false) {
    return makeCheck('B5.authDocs', '文档里的接口可达性口径 ↔ 0.3+ 鉴权语义', 'skip', `运行时 ${runtimeVersion} 早于 0.3，401 口径尚不适用`, { evidence, data: { stale } })
  }
  if (stale.length > 0) {
    return makeCheck('B5.authDocs', '文档里的接口可达性口径 ↔ 0.3+ 鉴权语义', 'warn', `发现 ${stale.length} 处文档仍宣称接口无需鉴权，与 0.3+ 的 401 栅栏语义冲突/可能过时`, { evidence, suggestion: '把口径改成「0.3.0 起插件 webServer 路由受浏览器信任栅栏保护：无凭据 → 401，带有效 cookie 才到达插件」。历史案例：context-layers README 已改。只提示，不改文档。', data: { stale } })
  }
  return makeCheck('B5.authDocs', '文档里的接口可达性口径 ↔ 0.3+ 鉴权语义', 'pass', `${available.length} 份文档中未发现「无需鉴权」类过时口径（提到 401 的 ${mentions401} 行）`, { evidence, data: { stale: [] } })
}

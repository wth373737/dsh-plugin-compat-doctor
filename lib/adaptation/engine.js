/**
 * M3：离线可验证的适配规划 / 变换引擎（骨架）。只读规划 + 纯函数 codemod；不修改任何真实插件文件。
 *
 * 输入：data/versions/<target>.json 内置 KB（0.4.0-rc.1 的 28 条升级指南 + release notes 重要变更）
 *       + data/adaptation/plugin-repos.json 插件仓库映射（本地路径 / ownedBy / autoEligible）。
 * 输出：per-plugin adaptation plan：每条 proposedChange / manualReview / uncertain 都引用 guide id、guide 源文件与行号；
 *       机械变更由 codemods 生成 before/after（只返回文本，不写盘）；真实执行留给未来版本升级/用户触发。
 *
 * 安全策略（写进 DESIGN §9）：仅 ownedBy=wth373737 && autoEligible=true 的插件将来可自动适配；先 plan → 人工确认/自动尝试 →
 * 备份（数据库目录+时间戳）→ 分支/worktree → 应用 codemod → 类型/单测+真实使用验收 → 证据写回 → commit/push；失败自动回滚并报告；不确定停下。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
export const MAPPINGS_PATH = path.join(ROOT, 'data', 'adaptation', 'plugin-repos.json')
export const SUPPORTED_TARGET = '0.4.0-rc.1'
const SOURCE_EXT = new Set(['.js', '.mjs', '.cjs', '.ts', '.tsx'])
const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'build', 'docs', 'data', 'test', 'tests', 'fixtures', 'snapshots', 'locale', '.engineering-team', 'backup', 'reports'])

function lineOf(source, index) { return source.slice(0, index).split('\n').length }

function applyRule(source, regex, replacer, meta) {
  const changes = []
  let out = ''
  let last = 0
  for (const m of source.matchAll(regex)) {
    const idx = m.index ?? 0
    const before = m[0]
    const after = replacer(...m)
    if (after === before) continue
    out += source.slice(last, idx) + after
    last = idx + before.length
    changes.push({ rule: meta.rule, guideId: meta.guideId, risk: meta.risk, line: lineOf(source, idx), before: before.trim(), after: after.trim() })
  }
  out += source.slice(last)
  return { text: changes.length ? out : source, changes }
}

/** 机械 codemod 规则（均有 0.4.0-rc.1 升级指南依据；只处理确定的写法，其他留给 manual/uncertain）。 */
export const CODEMODS = {
  'cordis-event-options': {
    rule: 'cordis-event-options', guideId: 'cordis-event-options', risk: 'low',
    description: 'ctx.on()/ctx.once() 第三参数布尔值 → { prepend: true }；false 直接删除第三参数',
    apply(source) {
      return applyRule(source,
        /(\bctx\.(?:on|once)\s*\(\s*)(['"`])([^'"`]+)\2(\s*,\s*)([A-Za-z_$][\w$.]*)(\s*,\s*)(true|false)(\s*\))/g,
        (m, p1, q, ev, p4, listener, p6, flag, p8) => flag === 'true' ? `${p1}${q}${ev}${q}${p4}${listener}${p6}{ prepend: true }${p8}` : `${p1}${q}${ev}${q}${p4}${listener}${p8}`,
        this)
    },
  },
  'cordis-associate-colon': {
    rule: 'cordis-associate-colon', guideId: 'cordis-associate-colon', risk: 'medium',
    description: '关联服务键名字符串字面量 remote.<ns> / connection.authentication / uiSession.<name> 的 . → :（只改带引号的服务键；ctx.remote.x 等属性访问保持不变）',
    apply(source) {
      return applyRule(source,
        /(['"])(remote\.[A-Za-z0-9_-]+|connection\.authentication|uiSession\.[A-Za-z0-9_-]+)\1/g,
        (m, q, key) => `${q}${key.replace('.', ':')}${q}`,
        this)
    },
  },
  'cordis-std-timer': {
    rule: 'cordis-std-timer', guideId: 'cordis-std-timer', risk: 'low',
    description: "timer 服务键 → std:timer：inject 数组里的 'timer'、ctx.get/set/provide/inject/isolate/intercept('timer')、ctx.timer → ctx.std.timer",
    apply(source) {
      let text = source
      let changes = []
      const collect = (res) => { text = res.text; changes = changes.concat(res.changes) }
      collect(applyRule(text, /(\binject\s*=\s*\[)([^\]]*)(\])/g, (m, a, inner, c) => `${a}${inner.replace(/(['"])timer\1/g, (mm, q) => `${q}std:timer${q}`)}${c}`, this))
      collect(applyRule(text, /\bctx\.(get|set|provide|inject|isolate|intercept)\s*\(\s*(['"])timer\2/g, (m, method, q) => `ctx.${method}(${q}std:timer${q}`, this))
      collect(applyRule(text, /\bctx\.timer\b/g, () => 'ctx.std.timer', this))
      // 行号基于原始 source：重新定位
      for (const ch of changes) {
        const i = source.indexOf(ch.before)
        if (i >= 0) ch.line = lineOf(source, i)
      }
      return { text, changes }
    },
  },
}

/** 对一段源码文本应用全部（或指定）codemod；纯函数，不写盘。 */
export function applyCodemods(source, { rules = Object.keys(CODEMODS) } = {}) {
  let text = source
  const changes = []
  for (const r of rules) {
    const def = CODEMODS[r]
    if (!def) throw new Error(`unknown codemod rule: ${r}`)
    const res = def.apply(text)
    text = res.text
    changes.push(...res.changes)
  }
  return { code: text, changes }
}

/** 人工/不确定探测（不改代码，只列出来等确认）。 */
export const MANUAL_RULES = [
  { id: 'agent-carrier', guideId: 'agent-carrier', pattern: /\bagentCarrier\b/g, risk: 'high', reason: 'agentCarrier 不再导出：需改为 scopeTarget(agent, agent) 并调整 import/依赖（跨行/多用途，自动改风险高）' },
  { id: 'subagent-parent-options', guideId: 'subagent-parent-options', pattern: /\bparentAgentOptionsForDelegation\b/g, risk: 'high', reason: '不再导出：改用 parent.model.current()/parent.options.maxTokens 或 resolveChildAgentOptions(...)，需人工判断语义' },
  { id: 'agent-loop-create', guideId: 'agent-loop-create', pattern: /\bagentLoop\.create\s*\(/g, risk: 'high', reason: 'ctx.agentLoop.create(id, options, meta) → ctx.agents.create({sessionId, agentOptions, meta}) 并改返回 handle；参数映射需人工核对' },
]

function walkSourceFiles(repoPath, maxFiles = 120) {
  const out = []
  const stack = [repoPath]
  while (stack.length > 0 && out.length < maxFiles) {
    const dir = stack.pop()
    let entries
    try { entries = fs.readdirSync(dir, { withFileTypes: true }) } catch { continue }
    for (const e of entries) {
      if (out.length >= maxFiles) break
      if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name) && !e.name.startsWith('.')) stack.push(path.join(dir, e.name)) }
      else if (e.isFile() && SOURCE_EXT.has(path.extname(e.name)) && !/\.min\./u.test(e.name)) out.push(path.join(dir, e.name))
    }
  }
  return out
}

function guideRef(kb, guideId) {
  const g = (kb?.guideEntries ?? []).find((x) => x.id === guideId)
  if (!g) return null
  return { guideId, item: g.item, summaryZh: g.summaryZh, source: g.source, links: g.links, scopeVersion: g.scopeVersion }
}

function detectUncertain(source) {
  const out = []
  const lines = source.split('\n')
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const evCall = /\bctx\.(?:on|once)\s*\(\s*[^,)]+,\s*[^,)]+,\s*([^)]+)/u.exec(line)
    // 只在「字符串事件 + 标识符 listener + 第三参数」形状下报 uncertain；箭头/函数 listener 的参数逗号不是第三参数。
    const arrowOrFnListener = /=>/u.test(line) || /\bfunction\b/u.test(line)
    if (evCall && !arrowOrFnListener && !/^\s*\{/u.test(evCall[1])) out.push({ rule: 'cordis-event-options', line: i + 1, snippet: line.trim().slice(0, 180), reason: 'ctx.on/once 第三参数不是 EventOptions 对象字面量（布尔/变量/表达式等），codemod 未自动改，需人工确认' })
    if (/\bctx\.(?:get|set|provide|inject|isolate|intercept)\s*\(\s*`[^`]*\$\{/u.test(line)) out.push({ rule: 'cordis-associate-colon', line: i + 1, snippet: line.trim().slice(0, 180), reason: '模板字符串动态服务键，无法静态确定新键名，需人工' })
    if (/\binject\s*=\s*\[[^\]]*\.\.\./u.test(line)) out.push({ rule: 'cordis-std-timer', line: i + 1, snippet: line.trim().slice(0, 180), reason: 'inject 数组含展开表达式，可能含动态服务键，需人工确认' })
  }
  return out
}

/** 规划单个仓库（只读扫描；绝不写文件）。 */
export function planRepo({ kb, repo, maxFiles = 120 }) {
  const plan = { plugin: repo.name, ownedBy: repo.ownedBy ?? 'unknown', autoEligible: repo.autoEligible === true && repo.ownedBy === 'wth373737', repoPath: repo.path, status: 'ok', filesScanned: 0, proposedChanges: [], manualReview: [], uncertain: [], notes: [] }
  if (repo.name === '@local/dsh-plugin-compat-doctor') {
    // 适配引擎自身不参与迁移扫描：工具描述/规则说明里的示例符号（agentCarrier、ctx.agentLoop.create 等）会被误当待迁移调用。
    plan.status = 'self'
    plan.notes.push('适配引擎/体检插件自身跳过（其工具描述与规则字符串包含示例符号，会污染检测；引擎及其 fixture 另行单测覆盖）')
    return plan
  }
  if (typeof repo.path !== 'string' || !/^(?:[A-Za-z]:[\\/]|\/)/u.test(repo.path) || !fs.existsSync(repo.path)) {
    plan.status = 'missing'
    plan.notes.push(repo.reason ?? '本地工作树不存在（git 依赖未检出等）；仅列出，不扫描')
    return plan
  }
  let stat
  try { stat = fs.statSync(repo.path) } catch { plan.status = 'missing'; return plan }
  if (!stat.isDirectory()) { plan.status = 'missing'; plan.notes.push('映射路径不是目录'); return plan }
  const files = walkSourceFiles(repo.path, maxFiles)
  for (const file of files) {
    const rel = path.relative(repo.path, file).replace(/\\/gu, '/')
    // 适配引擎自身的规则/夹具字符串不是待迁移调用：跳过引擎实现与 M2 driver 自身（避免自指噪声）。
    if (rel === 'lib/adaptation/engine.js' || rel.startsWith('lib/adaptation/') || rel.startsWith('lib/m2/')) continue
    // 自适配扫描：lib/checks/readiness.js 是检测用正则字典（模式字符串不是真实调用），不算待迁移代码。
    if (repo.name === '@local/dsh-plugin-compat-doctor-self-adapt' && rel === 'lib/checks/readiness.js') continue
    let source
    try { if (fs.statSync(file).size > 400_000) continue; source = fs.readFileSync(file, 'utf8') } catch { continue }
    plan.filesScanned++
    const res = applyCodemods(source)
    for (const ch of res.changes) {
      const ref = guideRef(kb, ch.guideId)
      plan.proposedChanges.push({ ...ch, file: rel, symbol: ch.rule, auto: true, guide: ref, sourceEvidence: ref ? { file: ref.source.file, line: ref.source.line } : null })
    }
    for (const rule of MANUAL_RULES) {
      const re = new RegExp(rule.pattern.source, 'g')
      for (const m of source.matchAll(re)) {
        const ref = guideRef(kb, rule.guideId)
        plan.manualReview.push({ rule: rule.id, guideId: rule.guideId, file: rel, line: lineOf(source, m.index ?? 0), symbol: m[0], risk: rule.risk, auto: false, reason: rule.reason, guide: ref, sourceEvidence: ref ? { file: ref.source.file, line: ref.source.line } : null })
      }
    }
    for (const u of detectUncertain(source)) plan.uncertain.push({ ...u, file: rel })
  }
  plan.riskSummary = { auto: plan.proposedChanges.length, manual: plan.manualReview.length, uncertain: plan.uncertain.length, highest: plan.manualReview.some((m) => m.risk === 'high') ? 'high' : (plan.proposedChanges.length ? 'low-medium' : 'none') }
  return plan
}

/**
 * 生成整个 profile 的离线适配计划（只读；不写任何插件文件）。
 * @param mappings 默认读取 data/adaptation/plugin-repos.json；测试可传虚拟映射
 */
export function planAdaptation({ kb, mappings, targetVersion = SUPPORTED_TARGET, now = new Date().toISOString(), maxFiles = 120 } = {}) {
  if (!kb || !Array.isArray(kb.guideEntries)) throw new Error('kb with guideEntries required')
  const mapObj = mappings ?? JSON.parse(fs.readFileSync(MAPPINGS_PATH, 'utf8'))
  const repos = Array.isArray(mapObj) ? mapObj : (mapObj.repositories ?? [])
  const plans = []
  for (const repo of repos) plans.push(planRepo({ kb, repo, maxFiles }))
  const known = new Set(repos.map((r) => r.name))
  return {
    schemaVersion: 1, mode: 'hypothetical-readonly-plan', targetVersion, generatedAt: now,
    kb: { version: kb.version, guideEntries: kb.guideEntries.length, importantChanges: (kb.importantChanges ?? []).length, source: 'data/versions/' + kb.version + '.json' },
    summary: {
      repositories: plans.length, scanned: plans.filter((p) => p.status === 'ok').length, missing: plans.filter((p) => p.status === 'missing').length,
      pluginsWithProposedChanges: plans.filter((p) => p.proposedChanges.length > 0).length, proposedChanges: plans.reduce((n, p) => n + p.proposedChanges.length, 0),
      manualReview: plans.reduce((n, p) => n + p.manualReview.length, 0), uncertain: plans.reduce((n, p) => n + p.uncertain.length, 0),
      autoEligiblePlugins: plans.filter((p) => p.autoEligible).length,
    },
    policy: {
      readOnly: true, modifiesRealPluginFiles: false, installsVersion: false,
      canAutoApply: '仅 ownedBy=wth373737 && autoEligible=true 且所有命中均为 auto codemod、无 high manual/uncertain 的插件，在未来真实版本升级/用户触发时；本工具只出计划，不写文件',
      stopAndReport: ['manualReview 存在 high', 'uncertain 非空', '未映射/第三方/无仓库路径', 'codemod 后类型检查/测试失败', '真实使用验收截图/断言失败'],
      executionPolicy: ['plan（只读）→ 用户在队列/弹窗批准（M4）或显式触发', '备份：插件目录快照到插件数据目录 backup/<timestamp>/（hash 记录）', '在 git 分支/worktree 或临时副本上应用 codemod', '运行 npm test/类型检查 + 真实使用场景（M2）验收', '验收通过才写证据并 commit/push 到对应 GitHub 仓库；失败自动回滚（还原备份/丢弃分支）并写 failed 记录与报告', '不自动提交第三方仓库、不越过用户审批、不安装 0.4（安装由用户/真实升级触发）'],
    },
    plans,
  }
}

/** 加载内置 KB（0.4.0-rc.1）。 */
export function loadTargetKB(targetVersion = SUPPORTED_TARGET) {
  const file = path.join(ROOT, 'data', 'versions', `${targetVersion}.json`)
  return JSON.parse(fs.readFileSync(file, 'utf8'))
}

export { ROOT as ADAPTATION_ROOT }

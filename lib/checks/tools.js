/**
 * B4 — 工具面：关键工具缺失、旧名残留、重名、resource-guard heavy 列表盲区、
 * $DSH_HOME/AGENTS.md 点名的工具是否存在。
 */
import { makeCheck } from '../check.js'

export const CORE_REQUIRED_TOOLS = Object.freeze([
  { name: 'pwsh', why: 'Windows 原生 shell；@linxin666 win-bash 的 replacePwsh 默认 true 会把它从工具面撤掉' },
  { name: 'win_bash', why: '@linxin666 win-bash 的持久 bash 工具' },
  { name: 'cordis_inspect', why: '0.3 把 cordis_inspect_* 五个工具合并成这一个' },
  { name: 'team_status', why: 'engineering-team 的业务工具（C3/C4 冒烟目标）' },
  { name: 'context_measure', why: 'context-layers 的容量读数（C3/C4 冒烟目标）' },
])

export const LEGACY_TOOL_NAMES = Object.freeze([
  'cordis_inspect_query', 'cordis_inspect_create', 'cordis_inspect_update', 'cordis_inspect_delete', 'cordis_inspect_list', 'cordis_inspect_get',
])

export function namesFromTools(tools) {
  if (!Array.isArray(tools)) return []
  return tools.map((t) => (typeof t === 'string' ? t : t?.name)).filter((n) => typeof n === 'string' && n.length > 0)
}

/** 从 resource-guard 的 lib/estimate.js 源码里解析 heavy 判定集合。 */
export function parseResourceGuardHeavy(source) {
  if (typeof source !== 'string' || source.length === 0) return null
  const setOf = (varName) => {
    const m = new RegExp(`const\\s+${varName}\\s*=\\s*new\\s+Set\\(\\[([^\\]]*)\\]\\)`, 'u').exec(source)
    if (!m) return null
    const items = [...m[1].matchAll(/['"]([^'"]+)['"]/gu)].map((x) => x[1])
    return items
  }
  const shellTools = setOf('SHELL_TOOLS')
  const fanoutTools = setOf('FANOUT_TOOLS')
  if (shellTools === null || fanoutTools === null) return null
  const prefixes = []
  const fnIdx = source.indexOf('function isHeavyTool')
  if (fnIdx >= 0) {
    const body = source.slice(fnIdx, fnIdx + 600)
    for (const m of body.matchAll(/startsWith\(\s*['"]([^'"]+)['"]\s*\)/gu)) prefixes.push(m[1])
  }
  if (prefixes.length === 0) return null
  return { shellTools, fanoutTools, prefixes }
}

export function isHeavyByGuard(guard, name) {
  if (!guard || typeof name !== 'string') return false
  return guard.shellTools.includes(name) || guard.fanoutTools.includes(name) || guard.prefixes.some((p) => name.startsWith(p))
}

/** 已知盲区：间接触发/唤醒类工具的前缀。 */
export const INDIRECT_FANOUT_PATTERNS = Object.freeze([
  { prefix: 'task_board_', why: '第三方任务看板可创建真实会话/定时任务（间接触发/唤醒）' },
  { prefix: 'team_', why: 'engineering-team 的 team_* 会写边文档并唤醒其他职位会话' },
])

/**
 * @param scoped 工具表是否来自 agent 作用域视图（Tool.listTools(agent)）。
 *   false = 只能拿到 unscoped root（例如 on-activate 自动体检），缺失关键工具只能标 unknown（未确认），不能当 fail。
 */
export function checkTools({ toolNames, sourceNote = '', scoped = true }) {
  const names = [...new Set(toolNames.filter((n) => typeof n === 'string' && n.length > 0))]
  const raw = toolNames.filter((n) => typeof n === 'string' && n.length > 0)
  const result = { names, total: names.length }
  if (names.length === 0) {
    return {
      checks: [makeCheck('B4.tools', '关键工具是否在工具面', 'unknown', '没有拿到 live 工具表', { evidence: ['工具表为空或采集失败'] })],
      data: result,
    }
  }
  const present = new Set(names)
  const missing = CORE_REQUIRED_TOOLS.filter((t) => !present.has(t.name))
  const legacyPresent = LEGACY_TOOL_NAMES.filter((n) => present.has(n))
  const duplicates = raw.filter((n, i) => raw.indexOf(n) !== i)
  const prefixMap = new Map()
  for (const n of names) {
    const p = n.includes('_') ? n.slice(0, n.indexOf('_')) : n
    if (!prefixMap.has(p)) prefixMap.set(p, [])
    prefixMap.get(p).push(n)
  }
  const multiPrefixes = [...prefixMap.entries()].filter(([, list]) => list.length > 1).map(([p, list]) => ({ prefix: p, tools: list }))

  const evidence = [`live 工具 ${names.length} 个${sourceNote ? `（来源：${sourceNote}）` : ''}`]
  if (missing.length > 0 && scoped === false) {
    evidence.push(`! unscoped root 视图未见：${missing.map((m) => m.name).join(', ')} —— 该视图不是 agent 可见工具面，只能算「未确认」，不能判定为缺失`)
  }
  for (const m of missing) evidence.push(`${missing.length > 0 && scoped === false ? '?' : '✗'} 缺工具 ${m.name}：${m.why}`)
  if (legacyPresent.length) evidence.push(`! 旧名工具仍在工具面：${legacyPresent.join(', ')}（0.3 已合并为 cordis_inspect）`)
  if (duplicates.length) evidence.push(`! 重名：${[...new Set(duplicates)].join(', ')}`)
  evidence.push(`多工具前缀 ${multiPrefixes.length} 组（仅列出分组，不含 owner，不能据此断定冲突）：${multiPrefixes.slice(0, 12).map((m) => `${m.prefix}_*(${m.tools.length})`).join('、')}${multiPrefixes.length > 12 ? ' …' : ''}`)
  evidence.push(`关键工具存在：${CORE_REQUIRED_TOOLS.filter((t) => present.has(t.name)).map((t) => t.name).join(', ') || '(无)'}`)

  // unscoped root 视图（无 agent 作用域，如 on-activate 自动体检）里缺关键工具无法确认，只能 unknown。
  const unconfirmedOnly = scoped === false && missing.length > 0 && duplicates.length === 0 && legacyPresent.length === 0
  let status = 'pass'
  let summary
  if (missing.length > 0 || duplicates.length > 0) {
    if (unconfirmedOnly) {
      status = 'unknown'
      summary = `unscoped root 工具表（${names.length} 个）中未见 ${missing.map((m) => m.name).join(', ')}；该视图不是 agent 可见工具面，缺失未确认（不计 fail）`
    } else {
      status = 'fail'
      summary = `工具面缺 ${missing.length} 个关键工具${missing.length ? `（${missing.map((m) => m.name).join(', ')}）` : ''}${duplicates.length ? `；重名 ${[...new Set(duplicates)].join(', ')}` : ''}`
    }
  } else if (legacyPresent.length > 0) {
    status = 'warn'
    summary = `关键工具齐全，但旧名工具仍在工具面：${legacyPresent.join(', ')}`
  } else {
    summary = `${CORE_REQUIRED_TOOLS.length} 个关键工具全部在工具面（共 ${names.length} 个工具）`
  }

  let suggestion = ''
  if (missing.length > 0 && scoped === false) {
    const detail = missing.some((m) => m.name === 'pwsh')
      ? '若 agent 视图仍缺 pwsh：已知因果链为 win-bash 行 id 漂移（dsh-win-bash → web-ui-win-bash）→ cordis.patch.yml 的 replacePwsh:false 覆盖不命中 → 回默认 true → win_bash 撤下 pwsh；先查 B1.patchIds 的 stale id。'
      : '若 agent 视图仍缺失：确认对应插件 bundle 已选、fiber active（见 rows / A4）。'
    suggestion = `本次清单是 unscoped root 视图（无 agent 作用域，例如激活后的自动体检），缺失不能判定为故障。请调用 compat_check（agent 作用域 Tool.listTools）确认；${detail}`
  } else if (missing.some((m) => m.name === 'pwsh')) {
    suggestion = 'pwsh 消失的已知因果链：win-bash 的行 id 漂移（dsh-win-bash → web-ui-win-bash）→ cordis.patch.yml 的 replacePwsh:false 覆盖不命中 → 回默认 true → win_bash 撤下 pwsh。先查 B1.patchIds 的 stale id；修好后请求头只在 resume（重启）时刷新，工具面热更新恢复不等于最终通过（needsRestart）。'
  } else if (missing.length > 0) {
    suggestion = '确认对应插件 bundle 是否已选、fiber 是否 active（见 rows / A4 声明）；缺失工具可能是加载失败或版本门拒绝的下游症状。'
  } else if (legacyPresent.length > 0) {
    suggestion = '旧工具名（如 cordis_inspect_query）调用会触发 auto-review 的 schema missing；改调 cordis_inspect。'
  }

  const checks = [makeCheck('B4.tools', '关键工具是否在工具面', status, summary, { evidence, suggestion, data: { missing: missing.map((m) => m.name), missingUnconfirmed: unconfirmedOnly, legacyPresent, duplicates: [...new Set(duplicates)], multiPrefixes, required: CORE_REQUIRED_TOOLS.map((t) => t.name) } })]
  return { checks, data: { ...result, missing: missing.map((m) => m.name), missingUnconfirmed: unconfirmedOnly, legacyPresent, duplicates: [...new Set(duplicates)], multiPrefixes } }
}

export function checkHeavyGuard({ guard, toolNames }) {
  const names = [...new Set(toolNames.filter((n) => typeof n === 'string'))]
  if (!guard || guard.present !== true) {
    return makeCheck('B4.heavyGuard', 'resource-guard heavy 列表 ↔ 实际工具（盲区提示）', 'skip', 'resource-guard 未安装或不是 link 源码，无法静态读取 heavy 列表', { data: { guard: guard ?? null } })
  }
  if (!guard.parsed) {
    return makeCheck('B4.heavyGuard', 'resource-guard heavy 列表 ↔ 实际工具（盲区提示）', 'unknown', '已找到 resource-guard，但无法从其源码解析 heavy 判定（实现可能已改动）', { evidence: [guard.sourcePath ? `source: ${guard.sourcePath}` : '', guard.error ?? ''].filter(Boolean), suggestion: '人工查看 resource-guard 的 lib/estimate.js 的 SHELL_TOOLS / FANOUT_TOOLS / isHeavyTool。' })
  }
  const covered = names.filter((n) => isHeavyByGuard(guard.parsed, n))
  const blind = []
  for (const n of names) {
    for (const pat of INDIRECT_FANOUT_PATTERNS) {
      if (n.startsWith(pat.prefix) && !isHeavyByGuard(guard.parsed, n)) blind.push({ tool: n, why: pat.why })
    }
  }
  const evidence = [
    `源码：${guard.sourcePath}`,
    `heavy 集合：SHELL_TOOLS=[${guard.parsed.shellTools.join(', ')}] FANOUT_TOOLS=[${guard.parsed.fanoutTools.join(', ')}] 前缀=[${guard.parsed.prefixes.join(', ')}]`,
    `按 heavy 规则命中的实际工具 ${covered.length} 个：${covered.slice(0, 20).join(', ') || '(无)'}`,
    blind.length ? `未覆盖的间接扇出工具 ${blind.length} 个：${[...new Set(blind.map((b) => b.tool))].join(', ')}` : '未发现已知盲区前缀的工具',
  ]
  if (blind.length > 0) {
    return makeCheck('B4.heavyGuard', 'resource-guard heavy 列表 ↔ 实际工具（盲区提示）', 'warn', `resource-guard 的 heavy 列表未覆盖 ${blind.length} 个间接触发/唤醒类工具（已知盲区，只提示不修改）`, { evidence, suggestion: '这类工具可能间接唤醒其他 agent 会话（team_*）或创建真实会话/定时任务（task_board_*），但其调用本身不在估算范围。可在 resource-guard 的 config.tools 里手动追加，或向其作者提议扩展 heavy 列表。本插件不代改。', data: { covered, blind: [...new Map(blind.map((b) => [b.tool, b])).values()], parsed: guard.parsed, sourcePath: guard.sourcePath } })
  }
  return makeCheck('B4.heavyGuard', 'resource-guard heavy 列表 ↔ 实际工具（盲区提示）', 'pass', `按 resource-guard heavy 规则命中 ${covered.length} 个实际工具，未发现已知盲区前缀工具`, { evidence, data: { covered, blind: [], parsed: guard.parsed, sourcePath: guard.sourcePath } })
}

const INSTRUCTION_TOOL_RE = /`([a-z][a-z0-9_]*_[a-z0-9_]+)`/gu
const INSTRUCTION_TOOL_PREFIXES = ['ollama_', 'team_', 'context_', 'task_board_', 'compat_', 'video_local_', 'mail_triage_', 'github_', 'mcp__']

/** 从 AGENTS.md 等指令文本里抽出点名工具（只取明显是工具名的模式）。 */
export function extractInstructionToolNames(text) {
  if (typeof text !== 'string') return []
  const found = new Set()
  for (const m of text.matchAll(INSTRUCTION_TOOL_RE)) {
    const name = m[1]
    if (INSTRUCTION_TOOL_PREFIXES.some((p) => name.startsWith(p))) found.add(name)
  }
  return [...found].sort()
}

export function checkInstructionTools({ agentsMdText, toolNames, sourceLabel = '$DSH_HOME/AGENTS.md' }) {
  if (typeof agentsMdText !== 'string' || agentsMdText.length === 0) {
    return makeCheck('B4.instructions', '指令里点名的工具是否真的存在', 'skip', `未读取到 ${sourceLabel}`, { evidence: [] })
  }
  const referenced = extractInstructionToolNames(agentsMdText)
  const present = new Set(toolNames)
  if (referenced.length === 0) {
    return makeCheck('B4.instructions', '指令里点名的工具是否真的存在', 'skip', `${sourceLabel} 中没有识别到点名的工具名`, { evidence: [] })
  }
  const missing = referenced.filter((n) => !present.has(n))
  const evidence = [`${sourceLabel} 点名的候选工具 ${referenced.length} 个：${referenced.join(', ')}`, ...missing.map((n) => `✗ 指令点名但工具面不存在：${n}`)]
  if (missing.length > 0) {
    return makeCheck('B4.instructions', '指令里点名的工具是否真的存在', 'warn', `${sourceLabel} 点名的 ${missing.length} 个工具在当前工具面不存在`, { evidence, suggestion: '指令里让 agent 调用的工具必须真的注册；确认对应插件已启用/active（例如 ollama_ask/ollama_batch 来自 dsh-plugin-ollama-bridge）。', data: { referenced, missing } })
  }
  return makeCheck('B4.instructions', '指令里点名的工具是否真的存在', 'pass', `${sourceLabel} 点名的 ${referenced.length} 个工具全部存在`, { evidence, data: { referenced, missing: [] } })
}

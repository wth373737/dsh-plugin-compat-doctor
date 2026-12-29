/**
 * B7 — 升级指南影响面映射（0.4 静态就绪提示）+ B6 存储就绪。
 *
 * 只做文本级静态扫描：在自有 link 插件源码与 profile 配置里找 0.4 破坏面的符号，
 * 输出「插件 × 风险条目 × 证据位置」。命中 = 需要人工复核的线索，不是确定的破坏。
 * 不做任何自动修改。
 */
import { makeCheck } from '../check.js'

export const TARGET_VERSION = '0.4.0-rc.1'

/**
 * 每条：从 0.4.0-rc.1 升级指南/发行说明提取的变更面 + 文本模式。
 * note 写清「只提示」。
 */
export const UPGRADE_ITEMS = Object.freeze([
  { id: 'service-key-colon', title: 'Cordis 关联服务键分隔符 . → :', severity: 'high', re: /['"]connection\.authentication['"]|ctx\.get\(\s*['"][a-z][a-z0-9_-]*\.[a-z][a-z0-9_.-]*['"]\s*\)/gu },
  { id: 'event-options-object', title: 'ctx.on()/ctx.once() 只接受 EventOptions 对象', severity: 'medium', re: /\bctx\.(?:on|once)\(/gu },
  { id: 'timer-service-key', title: 'timer 服务键 → std:timer、ctx.timer → ctx.std.timer', severity: 'high', re: /ctx\.timer\b|['"]timer['"]|std:timer/gu },
  { id: 'agentfactory-start', title: 'AgentFactory.start / agents.create 变更', severity: 'high', re: /AgentFactory\.start|agents\.create\(/gu },
  { id: 'agent-carrier-removed', title: 'agentCarrier / parentAgentOptionsForDelegation 移除', severity: 'high', re: /\bagentCarrier\b|\bparentAgentOptionsForDelegation\b/gu },
  { id: 'session-fork', title: 'Session fork 重构', severity: 'medium', re: /Session\.fork|session\.fork|\bforkSession\b/gu },
  { id: 'workflow-ralph-removed', title: 'workflow / Ralph 工具移除', severity: 'high', re: /\bworkflowEngine\b|\btool-workflow\b|\bRalph\b|name:\s*['"]workflow['"]/gu },
  { id: 'preset-tool-registry', title: '自定义 preset 必须声明 native/PTC 工具注册表', severity: 'medium', re: /tool-registry-(?:native|ptc)|agent-preset/gu },
  { id: 'storage-v3', title: 'workspace / schedule 存储域 v3（按 workspaceId 命名）', severity: 'medium', re: /workspace\/session-stop|ledger-v2|scheduler-v2|['"]storages['"]|workspace\.json/gu },
  { id: 'message-source-map', title: 'MessageSourceMap 来源改到 @deepseek-ai/dsh-llm/types', severity: 'medium', re: /\bMessages?SourceMap\b/gu },
  { id: 'workspace-files-controller', title: 'workspace files / controller 参数变化', severity: 'low', re: /\bworkspaceFiles\.|\bworkspaceController\.|workspace\/(?:read|list|search|stat)\b/gu },
  { id: 'compaction-aux-model', title: 'compaction / 辅助模型配置变化', severity: 'low', re: /\bcompaction\b|compactIfNeeded|compactNow/gu },
  { id: 'react-19', title: '前端 React 19', severity: 'low', re: /from\s+['"]react['"]|React\.createElement/gu },
  { id: 'slot-props', title: 'slot 标准 props useTheme / usePresentation', severity: 'medium', re: /\buseTheme\b|\busePresentation\b/gu },
  { id: 'session-activities-renamed', title: 'sessionActivities → sessionPanelActivities', severity: 'medium', re: /\bsessionActivities\b/gu },
  { id: 'panel-indicator-removed', title: 'conversation.session.panel.indicator 移除', severity: 'medium', re: /conversation\.session\.panel\.indicator/gu },
  { id: 'settings-general-item', title: 'settings.general.item → 分组 item slot', severity: 'medium', re: /settings\.general\.item/gu },
])

/** 在文本里逐行找命中。返回 [{line, text}]。 */
export function scanText(text, item, { maxPerSource = 12 } = {}) {
  if (typeof text !== 'string' || text.length === 0) return []
  const hits = []
  const lines = text.split(/\r?\n/u)
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (line.length > 3000) continue
    item.re.lastIndex = 0
    if (item.re.test(line)) {
      hits.push({ line: i + 1, text: line.trim().slice(0, 180) })
      if (hits.length >= maxPerSource) break
    }
  }
  return hits
}

/**
 * @param sources [{plugin, file, text}]  只含自有 link 插件源码与 profile 配置片段
 * @param extraProfiles [{label, text}]   profile 配置文本（如 cordis.patch.yml）
 * @param guide {path, text} | null       已下载的升级指南（仅作可读性证据）
 */
export function checkReadiness({ sources, extraProfiles = [], guide = null }) {
  const items = UPGRADE_ITEMS.map((item) => {
    const hits = []
    for (const src of sources) {
      for (const h of scanText(src.text, item)) hits.push({ plugin: src.plugin, file: src.file, line: h.line, text: h.text })
    }
    for (const p of extraProfiles) {
      for (const h of scanText(p.text, item)) hits.push({ plugin: '(profile)', file: p.label, line: h.line, text: h.text })
    }
    return { id: item.id, title: item.title, severity: item.severity, status: hits.length > 0 ? 'hit' : 'clean', hitCount: hits.length, hits: hits.slice(0, 30) }
  })
  const hitItems = items.filter((i) => i.hitCount > 0)
  const totalHits = hitItems.reduce((n, i) => n + i.hitCount, 0)
  const evidence = [
    `目标 ${TARGET_VERSION}（仅静态前瞻；当前不安装 0.4，不把 0.4 API 当可用）`,
    guide ? `升级指南参考：${guide.path}（${guide.text ? guide.text.length : 0} 字符${guide.text ? '' : '，未读取到内容'}）` : '未找到/未读取 0.4 升级指南原文；模式来自 01 任务书 B7 与 runbook 的已知变更面',
    `扫描源码文件 ${sources.length} 个（自有 link 插件），profile 配置 ${extraProfiles.length} 份`,
    `命中 ${hitItems.length} 个变更面、共 ${totalHits} 处（仅文本命中，需人工复核，不代表确定破坏）`,
    ...hitItems.map((i) => `${i.severity === 'high' ? '高' : i.severity === 'medium' ? '中' : '低'}风险 ${i.title}: ${i.hitCount} 处${i.hits.length ? ` 例: ${i.hits[0].plugin}/${i.hits[0].file}:${i.hits[0].line}` : ''}`),
  ]
  let status, summary
  if (sources.length === 0) {
    status = 'skip'; summary = '没有可扫描的自有插件源码（无法做 0.4 静态影响面映射）'
  } else if (totalHits > 0) {
    status = 'warn'; summary = `0.4 静态就绪：${hitItems.length} 个变更面命中 ${totalHits} 处（文本级线索，需人工判断）`
  } else {
    status = 'pass'; summary = '0.4 静态就绪：自有插件源码未命中已知变更面模式'
  }
  const readiness = { target: TARGET_VERSION, status, scannedFiles: sources.length, hitItems: hitItems.map((i) => i.id), totalHits, items }
  const check = makeCheck('B7.upgradeReadiness', '0.4 升级指南影响面映射（静态就绪提示）', status, summary, {
    evidence,
    suggestion: totalHits > 0 ? '逐条核对命中位置：0.4 是破坏性大版本；这里只列风险线索，不改代码、不催升级。用户惯例是停在每条线的 rc.5。' : '',
    data: readiness,
  })
  return { check, readiness }
}

/** B6 存储：只列出数据域并标为「0.4 迁移影响未自动判定」。 */
export function checkStorage({ domains }) {
  const list = domains ?? []
  if (list.length === 0) {
    return makeCheck('B6.storage', '存储/配置 schema 就绪（0.4：workspace/schedule v3）', 'skip', '未找到 $DSH_HOME/storages 数据域', { evidence: [] })
  }
  const evidence = [
    '0.4 目标：workspace 存储域 v3、schedule 存储域 v3（按 workspaceId 命名）。当前运行时 0.3.0-rc.5 的格式不一定是 v3；本检查不做迁移实验、不写真实数据。',
    ...list.map((d) => `${d.name}${d.kind === 'dir' ? '/' : ''}${d.bytes !== undefined ? ` (${d.bytes} B)` : ''}${d.versionMarkers ? ` — 标记: ${JSON.stringify(d.versionMarkers)}` : ''}${d.note ? ` — ${d.note}` : ''}`),
  ]
  return makeCheck('B6.storage', '存储/配置 schema 就绪（0.4：workspace/schedule v3）', 'unknown',
    `已列出 ${list.length} 个 $DSH_HOME/storages 数据域；0.4 的 v3 迁移影响需在目标版本探针中实测，当前无法自动判定为 pass`, {
      evidence,
      suggestion: '0.4 就绪阶段：在隔离探针里用真实数据副本验证 workspace/schedule 迁移（workspaceId 身份、session-stop 列表参数、MessageSourceMap 来源变化）；不要在真实数据上做迁移实验。',
      data: { domains: list, target: TARGET_VERSION },
    })
}

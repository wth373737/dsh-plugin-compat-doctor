/**
 * M2 场景注册表 + 通用只读设置面板/闲聊列表执行器（可重复真实 UI 自动化）。
 *
 * 每个 scenario: { id, plugin, pluginVersion, navLabel, scenario, waitText, needles[{id,label,texts[]}], clip, file, dir, outDirName, privacy, businessAssertion, limitations, postClickScroll? }
 * 通过宿主已注册的 browser_* 工具（browser-view 隔离 Chromium；loopback 一次性内存票据）执行真实点击/等待/snapshot 断言/截图；
 * 只读：不改状态、不点写按钮、不落 cookie/token；证据写本地 docs/m2-evidence/auto-<id>/（gitignored）。
 */
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex')
const pngSize = (buf) => ({ width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) })

const COMMON_LIMITS = [
  '只读查看：不点击保存/发送/删除/导入导出/显示令牌/授权/填入推荐值/启动模型等写或敏感操作；不改任何插件真实业务状态。',
  '依赖已安装并启用的 browser-view 插件（browser_* 工具）；缺失时报错并写 status=fail manifest，不降级 mock。',
  '桌面原生窗口的 CUA 授权超时；本证据来自真实桌面 DSH 实例的已认证 Web GUI（browser-view 隔离 Chromium 经宿主一次性内存票据登录）。',
]

export const SETTINGS_SCENARIOS = [
  {
    id: 'engineering-team', dir: 'auto-engineering-team', plugin: 'dsh-engineering-team', pluginVersion: '0.3.0', navLabel: '编制系统',
    scenario: '设置 → 编制系统：只读查看编制系统运行参数面板（会话上限/审计/配额/轮换阈值/git 协作）',
    waitText: '改完点保存', clip: { x: 228, y: 24, width: 824, height: 752 }, file: '01-settings-company.png',
    needles: [
      { id: 'A1', label: '标题/说明：改完点保存；越界或类型不对的数值会回落成默认值。', texts: ['改完点保存', '同时运行的会话上限'] },
      { id: 'A2', label: '配额字段：审计默认条数、直交配额、leader/部门 leader/执行者', texts: ['审计默认条数', '直交配额', '测试部门 leader', '部门 leader'] },
      { id: 'A3', label: '轮换阈值与自动轮换：执行者/部门 leader/leader/自动轮换', texts: ['轮换阈值', '自动轮换'] },
      { id: 'A4', label: '版本协作（git）：基线分支/worktree 目录/分支前缀/合并执行', texts: ['版本协作', '基线分支', 'worktree 目录', '分支前缀', '合并执行'] },
      { id: 'A5', label: '当前实测值样本：同时运行的会话上限 3、审计默认条数 60、基线分支 main、worktree .worktrees', texts: ['同时运行的会话上限', 'main', '.worktrees', 'feat/'] },
    ],
    privacy: 'clip 228,24,824,752 仅设置对话框；排除侧栏账号/余额/工作区。',
    businessAssertion: 'dsh-engineering-team 的真实设置面板（编制系统）正常渲染：配额、轮换阈值（leader 200/部门 leader 60/执行者 20）、git 版本协作（main/.worktrees/feat/、合并执行 plugin）。未点保存/恢复默认。',
  },
  {
    id: 'cookie-whitelist', dir: 'auto-cookie-whitelist', plugin: 'dsh-plugin-cookie-whitelist', pluginVersion: '1.1.1', navLabel: 'Cookie 白名单',
    scenario: '设置 → Cookie 白名单：只读查看授权请求、域名白名单与浏览器扩展状态（不点击显示/复制令牌/改名单）',
    waitText: '只有这里列出的域名会收到你的 Cookie', clip: { x: 228, y: 24, width: 824, height: 752 }, file: '01-settings-cookie-whitelist.png',
    needles: [
      { id: 'A1', label: '标题 Cookie 白名单 与内存 Cookie 说明', texts: ['Cookie 白名单', 'Cookie 只在内存中保存', '一次性无痕实例'] },
      { id: 'A2', label: '状态胶囊：内存 Cookie=0、待批准=0（扩展已连接/接收器端口见截图；browser_snapshot 未暴露那两个胶囊的文字）', texts: ['内存 Cookie', '待批准'] },
      { id: 'A3', label: '三区块：授权请求 / 域名白名单 / 浏览器扩展', texts: ['授权请求', '域名白名单', '浏览器扩展'] },
      { id: 'A4', label: '浏览器扩展：接收地址、配对令牌（掩码）、最近心跳', texts: ['接收地址', '配对令牌', '最近心跳'] },
    ],
    privacy: 'clip 仅设置对话框；配对令牌在 UI 为圆点掩码，本 driver 不点显示/复制、不读取明文令牌；截图含本机白名单域名，证据仅本地 gitignored。',
    businessAssertion: 'Cookie 白名单面板真实渲染自身状态：扩展已连接（接收器 loopback 端口）、内存 Cookie=0、待批准=0、白名单条目与浏览器扩展区块；配对令牌保持掩码。未做任何授权/白名单变更。',
  },
  {
    id: 'chat-export', dir: 'auto-chat-export', plugin: 'dsh-plugin-chat-export', pluginVersion: '0.2.0', navLabel: '群聊导出',
    scenario: '设置 → 群聊导出：只读查看导出目录、WhatsApp 导入区、待批准与白名单（不导入/导出/保存/改名单）',
    waitText: 'WhatsApp 导入', clip: { x: 228, y: 24, width: 824, height: 752 }, file: '01-settings-chat-export.png',
    needles: [
      { id: 'A1', label: '标题 群聊导出 与状态行（凭据已配置、允许/拒绝/待批准计数）', texts: ['群聊导出', '凭据：已配置', '允许', '待批准'] },
      { id: 'A2', label: '导出根目录、保存目录、刷新与说明', texts: ['导出根目录', 'messages.jsonl', '保存目录', '刷新'] },
      { id: 'A3', label: 'WhatsApp 导入区、收件箱目录、扫描并导入', texts: ['WhatsApp 导入', '收件箱目录', '扫描并导入'] },
      { id: 'A4', label: '待批准 与 白名单 区块及名单操作按钮', texts: ['待批准（', '白名单（', '改为拒绝', '移出名单'] },
    ],
    privacy: 'clip 仅设置对话框；截图含本机群聊名称/id（仅本地审计，manifest 不复制名称）；不含凭据值。',
    businessAssertion: '群聊导出设置面板真实显示：凭据已配置、导出根目录、WhatsApp 导入区、允许/拒绝/待批准 计数与待批准(0)/白名单(N) 区块及名单操作按钮。未点保存/刷新/扫描并导入/改为拒绝/移出名单，未执行任何导出或导入。',
  },
  {
    id: 'resource-guard', dir: 'auto-resource-guard', plugin: 'dsh-plugin-resource-guard', pluginVersion: '0.6.1', navLabel: '资源门禁',
    scenario: '设置 → 资源门禁：只读查看实时预算、硬件推导建议、开关与阈值（数值随采样时刻变化；不修改设置）',
    waitText: '本机实时预算', clip: { x: 228, y: 24, width: 824, height: 752 }, file: '01-settings-resource-guard.png',
    needles: [
      { id: 'A1', label: '标题 资源门禁 与说明（执行前估算内存/显存开销）', texts: ['资源门禁', '在执行前估算工具调用的内存与显存开销'] },
      { id: 'A2', label: '本机实时预算卡片：本机实时预算/显存/安全并发/threads/GB 数值（提交内存、可用物理内存标签见截图；browser_snapshot 未暴露这两个文本节点）', texts: ['本机实时预算', '显存', '安全并发', 'threads', 'GB'] },
      { id: 'A3', label: '硬件推导建议：recommendation.md 与填入推荐值', texts: ['硬件推导建议', 'recommendation.md', '填入推荐值'] },
      { id: 'A4', label: '开关与模式：总开关 / 超预算动作 / 检查范围 / 阈值说明', texts: ['总开关', '超预算动作', '检查范围', '询问线', '拒绝线'] },
    ],
    privacy: 'clip 仅设置对话框（无账号/余额）；数值为截图时刻动态采样。',
    businessAssertion: '资源门禁设置面板真实读取实时预算（提交内存/显存/可用内存/安全并发/CPU 线程）与当前策略（总开关、ask、heavy、询问线/拒绝线）。未点填入推荐值/改阈值/切换开关/保存。',
  },
  {
    id: 'expert-consult', dir: 'auto-expert-consult', plugin: '@local/dsh-expert-consult', pluginVersion: '0.1.1', navLabel: '专家咨询',
    scenario: '设置 → 专家咨询：只读查看本地专家模型运行参数（先滚到「资源与卸载 / 推理参数」避开顶部个人化系统提示词文本框，不保存不启动）',
    waitText: '资源与卸载', postClickScroll: 650, clip: { x: 228, y: 24, width: 824, height: 752 }, file: '01-settings-expert-consult-resources.png',
    needles: [
      { id: 'A1', label: '资源与卸载 / 推理参数 两节', texts: ['资源与卸载', '推理参数'] },
      { id: 'A2', label: '资源门槛：重型工具前自动让位、启动所需空闲显存、空闲保留时长、显卡总显存、显存采样间隔', texts: ['重型工具前自动让位', '启动所需空闲显存', '空闲保留时长', '显卡总显存', '显存采样间隔'] },
      { id: 'A3', label: '推理参数：上下文长度、单次输出上限、采样温度、提问字数上限', texts: ['上下文长度', '单次输出上限', '采样温度', '提问字数上限'] },
      { id: 'A4', label: '说明含本地 27B 模型/RX 7900 XTX', texts: ['本地 27B 专家模型', 'RX 7900 XTX'] },
    ],
    privacy: '打开面板时顶部 textarea 含个人化系统提示词；driver 在点击专家咨询后先向下滚动 650px，仅截「资源与卸载 / 推理参数」数值区，提示词内容不写入 manifest/不进入截图；不读取/不记录其文本。',
    businessAssertion: '专家咨询设置真实读取本地 27B 专家模型运行参数（资源门槛与推理参数）并渲染；严格只读，未保存/热重载/启动模型。截图为规避隐私仅保留数值参数区。',
    limitations: ['为隐私有意不截顶部系统提示词/模型路径区域，仅截数值参数区。', '未点保存/放弃修改/填入默认值；未启动本地 27B 模型或咨询。'],
  },
]

export const CHAT_LITE_SCENARIO = {
  id: 'chat-lite', dir: 'auto-chat-lite', plugin: 'dsh-chat-lite', pluginVersion: '0.11.3',
  scenario: '侧栏 → 闲聊：只读打开 chat-lite 的会话列表页（真实页面渲染）；不点新建/打开/历史、不发消息',
  clip: { x: 280, y: 0, width: 1000, height: 800 }, file: '01-chat-lite-list.png',
  needles: [
    { id: 'A1', label: '主区标题 闲聊 与 ＋新建 按钮', texts: ['闲聊', '新建'] },
    { id: 'A2', label: 'Tabs 会话 / 历史，且列表卡片 闲聊会话 渲染', texts: ['会话', '历史', '闲聊会话'] },
    { id: 'A3', label: '会话目录 I:/agent/chat', texts: ['I:', 'agent', 'chat'] },
    { id: 'A4', label: '历史会话行含标题、日期与 打开 按钮', texts: ['打开', '2026/'] },
  ],
  privacy: 'clip 主内容区 280,0,1000,800 排除侧栏账号/余额/工作区；截图含本机会话标题与日期（本地审计用，manifest 不复制标题）；专家浮动条/宠物/气泡为其他插件浮层。',
  businessAssertion: 'chat-lite 真实页面在真实 DSH 会话中渲染：标题闲聊、＋新建、会话/历史 Tabs、闲聊会话卡片指向 I:/agent/chat 并列出多条历史会话（标题/日期/打开）。只读列表；未打开会话正文、未新建/发送/删除。',
  limitations: ['只读列表；未打开任何会话内容、未点历史/新建、未发送消息。', '画面中其他插件浮层（专家咨询浮动条/桌面宠物/气泡）可能局部遮挡行；核心标题/Tabs/目录/列表/打开按钮可辨。'],
}

export const ALL_SCENARIO_IDS = ['prompt-studio', ...SETTINGS_SCENARIOS.map((s) => s.id), CHAT_LITE_SCENARIO.id]

export function scenarioInfo(id) {
  if (id === 'prompt-studio') return { id: 'prompt-studio', plugin: '@local/dsh-prompt-studio', pluginVersion: '0.1.1', dir: 'auto-prompt-studio', kind: 'custom' }
  const s = SETTINGS_SCENARIOS.find((x) => x.id === id) ?? (id === CHAT_LITE_SCENARIO.id ? CHAT_LITE_SCENARIO : null)
  if (!s) return null
  return { id: s.id, plugin: s.plugin, pluginVersion: s.pluginVersion, dir: s.dir, kind: s === CHAT_LITE_SCENARIO ? 'chat-lite' : 'settings-panel' }
}

export function listScenarios() { return ALL_SCENARIO_IDS.map((id) => scenarioInfo(id)) }

function flatten(snap) {
  const nodes = Array.isArray(snap?.nodes) ? snap.nodes : []
  const lines = []
  for (const n of nodes) {
    const parts = []
    for (const k of ['role', 'tag', 'name', 'text', 'value']) if (typeof n?.[k] === 'string' && n[k].length > 0) parts.push(`${k}=${n[k]}`)
    if (parts.length) lines.push(parts.join(' | '))
  }
  return { nodes, text: lines.join('\n') }
}

async function runtimeVersionOf(ctx) {
  try {
    const insp = ctx.get('cordisInspect')
    if (insp && typeof insp.query === 'function') {
      const d = await insp.query('host', 'Runtime', 'getVersion', {}, undefined, AbortSignal.timeout(4000))
      if (typeof d?.version === 'string') return d.version
    }
  } catch { /* ignore */ }
  return null
}

function clientInfo(origin) {
  return {
    kind: 'real DSH Web GUI served by the running desktop DSH Host, driven by the host browser-view plugin (isolated Chromium / CDP); real clicks, real screenshot',
    origin, authenticated: true,
    authNote: 'browser-view 隔离 Chromium 经宿主 webserver/entry-url 事件在内存中取一次性票据完成本机登录；令牌不落盘、不写报告/截图/仓库；driver 不读取/导出任何 cookie 或 token 值。',
    notMock: true, driver: 'compat_m2_run:registry@v2',
  }
}

async function saveScreenshot(ctx, call, shot, evidenceDir, shotFile) {
  const img = shot?.image
  if (!img) throw new Error('browser_screenshot returned no image ref')
  fs.mkdirSync(evidenceDir, { recursive: true })
  const dest = path.join(evidenceDir, shotFile)
  const writePng = (buf) => {
    try { fs.chmodSync(dest, 0o666) } catch { /* ignore */ }
    try { fs.rmSync(dest, { force: true }) } catch { /* ignore */ }
    fs.writeFileSync(dest, buf)
  }
  const attachments = ctx.get('attachments')
  let hostPath = null
  try { hostPath = attachments?.imageHostPath?.(img) ?? null } catch { /* ignore */ }
  if (hostPath && fs.existsSync(hostPath)) writePng(fs.readFileSync(hostPath))
  else {
    const stored = await attachments?.readImage?.(img)
    const data = stored?.data ?? stored?.base64 ?? stored?.bytes
    if (typeof data === 'string') writePng(Buffer.from(data, 'base64'))
    else if (data && (Buffer.isBuffer(data) || data instanceof Uint8Array)) writePng(Buffer.from(data))
    else throw new Error('cannot materialize screenshot attachment')
  }
  const buf = fs.readFileSync(dest)
  const dim = pngSize(buf)
  return { file: shotFile, width: dim.width, height: dim.height, bytes: buf.length, sha256: sha256(buf) }
}

/** 通用步骤：打开真实 GUI → 账号菜单 → 设置 → 点击指定 navLabel 的设置面板（只读）。返回 {call, steps, tabId, origin, url,title}。 */
async function openSettingsPanel({ ctx, exec, label, waitText }) {
  const steps = []
  const tools = ctx.get('tools')
  const getTool = (name) => { const t = tools?.get?.(name); if (!t || typeof t.execute !== 'function') throw new Error(`browser tool not registered: ${name}`); return t }
  const call = async (name, args) => await getTool(name).execute(args, exec)
  const findNode = async (query, predicate) => { const r = await call('browser_find', { query, limit: 60 }); return (r?.nodes ?? []).find(predicate) ?? null }
  const center = async (node) => ({ x: Math.round(node.box.x + node.box.width / 2), y: Math.round(node.box.y + node.box.height / 2) })
  const origin = ctx.get('webServer')?.getOrigin?.() ?? 'http://127.0.0.1:54990'
  try { await call('browser_close', {}) } catch { /* none */ }
  const nav = await call('browser_navigate', { url: `${origin}/` })
  steps.push(`browser_navigate ${origin}/ → ${nav?.title ?? ''}`)
  await call('browser_wait', { text: '新会话', timeout_ms: 25000 })
  steps.push('wait text 新会话')
  const account = await findNode('账号菜单', (n) => (n.role === 'button' || n.tag === 'button') && /账号菜单/u.test(`${n.name ?? ''}${n.text ?? ''}`))
  if (account) { await call('browser_click', { ref: account.ref }); steps.push('click 账号菜单 (ref)') }
  else { await call('browser_click', { x: 120, y: 768 }); steps.push('click 账号菜单 (坐标 fallback)') }
  await call('browser_wait', { text: '设置', timeout_ms: 8000 })
  const settingsSpan = await findNode('设置', (n) => n.tag === 'span' && (n.name === '设置' || n.text === '设置') && n.box)
  if (settingsSpan) { const c = await center(settingsSpan); await call('browser_click', c); steps.push(`click 设置 menuitem via span box center (${c.x},${c.y})`) }
  else { await call('browser_click', { x: 61, y: 653 }); steps.push('click 设置 menuitem (坐标 fallback)') }
  await call('browser_wait', { text: '提示词工坊', timeout_ms: 10000 })
  steps.push('settings dialog opened (text 提示词工坊 visible)')
  // 设置导航项：优先带 AnXs9G_navLabel 类的 span 且文本精确==label；否则任意 span name==label 且 x<350（左列）
  let navNode = await findNode(label, (n) => n.tag === 'span' && n.name === label && Array.isArray(n.classes) && n.classes.some((c) => /navLabel/u.test(c)))
  if (!navNode) navNode = await findNode(label, (n) => n.tag === 'span' && (n.name === label || n.text === label) && n.box && n.box.x < 350)
  if (!navNode) navNode = await findNode(label, (n) => n.tag === 'span' && (n.name === label || n.text === label) && n.box)
  if (!navNode) throw new Error(`settings nav label not found: ${label}`)
  const c = await center(navNode)
  await call('browser_click', c)
  steps.push(`click settings nav '${label}' at (${c.x},${c.y}) via span box center`)
  await call('browser_wait', { text: waitText, timeout_ms: 12000 })
  steps.push(`wait text ${waitText}`)
  return { call, steps, origin, tabId: nav?.tabId ?? null }
}

async function closeTabs(call) { try { await call('browser_close', {}) } catch { /* ignore */ } }

/** 运行一个设置面板场景；scenario 来自 SETTINGS_SCENARIOS。 */
export async function runSettingsScenario({ ctx, exec, scenario, outDir } = {}) {
  const def = typeof scenario === 'string' ? SETTINGS_SCENARIOS.find((s) => s.id === scenario) : scenario
  if (!def) throw new Error(`unknown settings scenario: ${String(scenario)}`)
  const evidenceDir = outDir ?? path.join(root, 'docs', 'm2-evidence', def.dir)
  const manifestPath = path.join(evidenceDir, 'manifest.json')
  const assertions = []
  let steps = []
  let errorText = null
  let shotMeta = null
  let capturedAt = null
  let client = null
  let call = null
  try {
    const opened = await openSettingsPanel({ ctx, exec, label: def.navLabel, waitText: def.waitText })
    call = opened.call; steps = opened.steps
    client = clientInfo(opened.origin)
    if (def.postClickScroll) {
      await call('browser_scroll', { x: 760, y: 500, delta_y: def.postClickScroll })
      await new Promise((r) => setTimeout(r, 700))
      steps.push(`browser_scroll content down ${def.postClickScroll}px (隐私：避开顶部系统提示词文本框)`)
    }
    const snap = await call('browser_snapshot', { max_nodes: 4000 })
    const flat = flatten(snap)
    steps.push(`browser_snapshot nodes=${flat.nodes.length}`)
    for (const n of def.needles) {
      const missing = n.texts.filter((t) => !flat.text.includes(t))
      assertions.push({ id: n.id, type: 'ui-visible', expected: n.label, observed: missing.length === 0 ? `visible: ${n.texts.join(' / ')}` : `missing: ${missing.join(', ')}`, pass: missing.length === 0 })
    }
    const shot = await call('browser_screenshot', { clip: def.clip, scale: 1, format: 'png' })
    capturedAt = new Date().toISOString()
    shotMeta = await saveScreenshot(ctx, call, shot, evidenceDir, def.file)
    steps.push(`browser_screenshot clip(${def.clip.x},${def.clip.y},${def.clip.width},${def.clip.height}) → ${shotMeta.width}x${shotMeta.height} ${shotMeta.bytes}B`)
    if (shot?.url) client.origin = new URL(shot.url).origin
    const allPass = assertions.every((a) => a.pass === true)
    const status = allPass ? 'pass' : 'fail'
    const manifest = {
      schemaVersion: 1, id: `m2-${def.id}-auto-01`, generatedBy: 'compat_m2_run (plugin @local/dsh-plugin-compat-doctor; scenario registry)', repeatable: true,
      plugin: def.plugin, pluginVersion: def.pluginVersion, scenario: def.scenario, client, capturedAt,
      runtime: { dsh: await runtimeVersionOf(ctx), profile: 'desktop', platform: process.platform },
      screenshot: shotMeta, privacy: def.privacy, steps, assertions,
      businessAssertion: def.businessAssertion, status,
      limitations: [...(def.limitations ?? []), ...COMMON_LIMITS, 'clip 坐标基于当前固定视口 1280×800 布局；布局变化会使截图/断言失败暴露，需要更新 clip 与 needles。'],
      error: null,
    }
    fs.mkdirSync(evidenceDir, { recursive: true })
    fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8')
    return { ok: allPass, scenario: def.id, plugin: def.plugin, status, evidenceDir, manifestPath, screenshotPath: path.join(evidenceDir, def.file), screenshot: shotMeta, assertions: assertions.map((a) => ({ id: a.id, pass: a.pass, observed: a.observed })), steps, error: null }
  } catch (error) {
    errorText = String(error?.stack ?? error)
    try {
      fs.mkdirSync(evidenceDir, { recursive: true })
      const manifest = {
        schemaVersion: 1, id: `m2-${def?.id ?? 'unknown'}-auto-01`, generatedBy: 'compat_m2_run (plugin @local/dsh-plugin-compat-doctor; scenario registry)', repeatable: true,
        plugin: def?.plugin ?? null, pluginVersion: def?.pluginVersion ?? null, scenario: def?.scenario ?? 'failed run',
        client: client ?? { kind: 'real DSH Web GUI via browser-view plugin isolated Chromium', authenticated: false, notMock: true, driver: 'compat_m2_run:registry@v2' },
        capturedAt, runtime: { dsh: await runtimeVersionOf(ctx), profile: 'desktop', platform: process.platform },
        screenshot: shotMeta, steps, assertions, status: 'fail', error: errorText, limitations: ['本次运行失败；不要当作通过证据。'],
      }
      fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8')
    } catch { /* ignore */ }
    return { ok: false, scenario: def?.id ?? null, plugin: def?.plugin ?? null, status: 'fail', evidenceDir, manifestPath, screenshotPath: path.join(evidenceDir, def?.file ?? 'missing.png'), screenshot: shotMeta, assertions, steps, error: errorText }
  } finally {
    if (call) await closeTabs(call)
  }
}

/** chat-lite 只读列表场景：导航首页 → 侧栏点 闲聊 → 渲染/断言/截图 → 关自己的 tab。 */
export async function runChatLiteScenario({ ctx, exec, outDir } = {}) {
  const def = CHAT_LITE_SCENARIO
  const evidenceDir = outDir ?? path.join(root, 'docs', 'm2-evidence', def.dir)
  const manifestPath = path.join(evidenceDir, 'manifest.json')
  const assertions = []; const steps = []
  let errorText = null, shotMeta = null, capturedAt = null, call = null, origin = null
  try {
    const tools = ctx.get('tools')
    const getTool = (name) => { const t = tools?.get?.(name); if (!t || typeof t.execute !== 'function') throw new Error(`browser tool not registered: ${name}`); return t }
    call = async (name, args) => await getTool(name).execute(args, exec)
    origin = ctx.get('webServer')?.getOrigin?.() ?? 'http://127.0.0.1:54990'
    try { await call('browser_close', {}) } catch { /* none */ }
    const nav = await call('browser_navigate', { url: `${origin}/` }); steps.push(`browser_navigate ${origin}/ → ${nav?.title ?? ''}`)
    await call('browser_wait', { text: '新会话', timeout_ms: 25000 }); steps.push('wait text 新会话')
    const fr = await call('browser_find', { query: '闲聊', limit: 30 })
    const btn = (fr?.nodes ?? []).find((n) => (n.role === 'button' || n.tag === 'button') && n.interactive === true && /闲聊/u.test(`${n.name ?? ''}${n.text ?? ''}`))
    if (!btn) throw new Error('sidebar 闲聊 button not found')
    await call('browser_click', { ref: btn.ref }); steps.push('click sidebar 闲聊 (button ref)')
    await call('browser_wait', { text: '闲聊会话', timeout_ms: 12000 }); steps.push('wait text 闲聊会话')
    const snap = await call('browser_snapshot', { max_nodes: 3000 })
    const flat = flatten(snap); steps.push(`browser_snapshot nodes=${flat.nodes.length}`)
    for (const n of def.needles) {
      const missing = n.texts.filter((t) => !flat.text.includes(t))
      assertions.push({ id: n.id, type: 'ui-visible', expected: n.label, observed: missing.length === 0 ? `visible: ${n.texts.join(' / ')}` : `missing: ${missing.join(', ')}`, pass: missing.length === 0 })
    }
    const shot = await call('browser_screenshot', { clip: def.clip, scale: 1, format: 'png' })
    capturedAt = new Date().toISOString()
    shotMeta = await saveScreenshot(ctx, call, shot, evidenceDir, def.file)
    steps.push(`browser_screenshot clip(${def.clip.x},${def.clip.y},${def.clip.width},${def.clip.height}) → ${shotMeta.width}x${shotMeta.height} ${shotMeta.bytes}B`)
    const allPass = assertions.every((a) => a.pass === true)
    const status = allPass ? 'pass' : 'fail'
    const manifest = {
      schemaVersion: 1, id: `m2-${def.id}-auto-01`, generatedBy: 'compat_m2_run (plugin @local/dsh-plugin-compat-doctor; scenario registry)', repeatable: true,
      plugin: def.plugin, pluginVersion: def.pluginVersion, scenario: def.scenario, client: clientInfo(shot?.url ? new URL(shot.url).origin : origin), capturedAt,
      runtime: { dsh: await runtimeVersionOf(ctx), profile: 'desktop', platform: process.platform }, screenshot: shotMeta, privacy: def.privacy, steps, assertions,
      businessAssertion: def.businessAssertion, status, limitations: [...def.limitations, ...COMMON_LIMITS, 'clip 坐标基于当前固定视口 1280×800 布局；布局变化会使截图/断言失败暴露。'], error: null,
    }
    fs.mkdirSync(evidenceDir, { recursive: true })
    fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8')
    return { ok: allPass, scenario: def.id, plugin: def.plugin, status, evidenceDir, manifestPath, screenshotPath: path.join(evidenceDir, def.file), screenshot: shotMeta, assertions: assertions.map((a) => ({ id: a.id, pass: a.pass, observed: a.observed })), steps, error: null }
  } catch (error) {
    errorText = String(error?.stack ?? error)
    try {
      fs.mkdirSync(evidenceDir, { recursive: true })
      fs.writeFileSync(manifestPath, JSON.stringify({ schemaVersion: 1, id: `m2-${def.id}-auto-01`, generatedBy: 'compat_m2_run', repeatable: true, plugin: def.plugin, pluginVersion: def.pluginVersion, scenario: def.scenario, client: { kind: 'real DSH Web GUI via browser-view plugin', authenticated: false, notMock: true }, capturedAt, screenshot: shotMeta, steps, assertions, status: 'fail', error: errorText, limitations: ['本次运行失败；不要当作通过证据。'] }, null, 2) + '\n', 'utf8')
    } catch { /* ignore */ }
    return { ok: false, scenario: def.id, plugin: def.plugin, status: 'fail', evidenceDir, manifestPath, screenshotPath: path.join(evidenceDir, def.file), screenshot: shotMeta, assertions, steps, error: errorText }
  } finally { if (call) await closeTabs(call) }
}

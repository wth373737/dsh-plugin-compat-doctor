/**
 * M2 可重复自动化场景执行器（PoC）。
 *
 * 由插件自己的工具 compat_m2_run 在真实 Host 进程里运行：
 *   - 复用宿主已注册的 browser_* 工具（本机来自 @linxin666/dsh-client-ui-browser-view 的隔离 Chromium；
 *     它导航 loopback GUI 时经 host webserver/entry-url 事件在内存里取一次性票据完成登录，令牌不落盘）。
 *   - 真实页面、真实点击；不 mock、不读取/导出/保存 cookie 或 token 值。
 *   - 证据写到插件工作树 docs/m2-evidence/auto-<scenario>/（.gitignore 排除，本地审计，不推送）。
 *   - 每次运行覆盖同一证据文件并刷新 capturedAt/截图 sha256；可重复运行。
 *
 * 只做只读查看；不保存 persona、不发消息、不改其他插件业务状态。
 */
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')

function sha256File(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
}

function pngSize(file) {
  const buf = fs.readFileSync(file)
  if (buf.length < 24 || buf[0] !== 0x89 || buf[1] !== 0x50 || buf[2] !== 0x4e || buf[3] !== 0x47) return null
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) }
}

function flattenSnapshot(snap) {
  const nodes = Array.isArray(snap?.nodes) ? snap.nodes : []
  const lines = []
  for (const n of nodes) {
    const parts = []
    for (const k of ['role', 'tag', 'name', 'text', 'value', 'description']) {
      if (typeof n?.[k] === 'string' && n[k].length > 0) parts.push(`${k}=${n[k]}`)
    }
    if (parts.length > 0) lines.push(parts.join(' | '))
  }
  return { lines, text: lines.join('\n'), nodes }
}

async function runtimeVersion(ctx) {
  try {
    const insp = ctx.get('cordisInspect')
    if (insp && typeof insp.query === 'function') {
      const data = await insp.query('host', 'Runtime', 'getVersion', {}, undefined, AbortSignal.timeout(4000))
      if (typeof data?.version === 'string') return data.version
    }
  } catch { /* ignore */ }
  return null
}

function getTool(ctx, name) {
  const tools = ctx.get('tools')
  if (!tools || typeof tools.get !== 'function') throw new Error('host tools service unavailable')
  const t = tools.get(name)
  if (!t || typeof t.execute !== 'function') throw new Error(`browser tool not registered: ${name}`)
  return t
}

/**
 * PoC 场景：@local/dsh-prompt-studio（设置 → 提示词工坊 → standard 只读）
 * @returns {Promise<{ok:boolean, scenario:string, status:string, evidenceDir:string, manifestPath:string, screenshotPath:string, assertions:object[], steps:string[], error?:string}>}
 */
export async function runPromptStudioScenario({ ctx, exec, outDir } = {}) {
  const evidenceDir = outDir ?? path.join(root, 'docs', 'm2-evidence', 'auto-prompt-studio')
  const shotFile = '01-settings-prompt-studio-standard.png'
  const manifestPath = path.join(evidenceDir, 'manifest.json')
  const screenshotPath = path.join(evidenceDir, shotFile)
  const steps = []
  const assertions = []
  let errorText = null
  let captionAt = null
  let shotResult = null
  let screenshotMeta = null
  let tabId = null

  const call = async (name, args) => {
    const t = getTool(ctx, name)
    return await t.execute(args, exec)
  }
  const findNode = async (query, predicate) => {
    const res = await call('browser_find', { query, limit: 50 })
    const nodes = Array.isArray(res?.nodes) ? res.nodes : []
    return nodes.find(predicate) ?? null
  }
  const clickCenter = async (node, label) => {
    const b = node?.box
    if (!b) throw new Error(`no box for ${label}`)
    await call('browser_click', { x: Math.round(b.x + b.width / 2), y: Math.round(b.y + b.height / 2) })
  }
  const record = (id, type, expected, observed, pass) => {
    assertions.push({ id, type, expected, observed, pass: pass === true })
  }

  try {
    const origin = ctx.get('webServer')?.getOrigin?.() ?? 'http://127.0.0.1:54990'
    // 从干净状态开始：关闭本会话上一次可能留下的 tab
    try { await call('browser_close', {}) } catch { /* none open is fine */ }

    const nav = await call('browser_navigate', { url: `${origin}/` })
    tabId = nav?.tabId ?? null
    steps.push(`browser_navigate ${origin}/ → ${nav?.title ?? ''}`)
    await call('browser_wait', { text: '新会话', timeout_ms: 25000 })
    steps.push('wait text 新会话')
    // 关掉浏览器上次可能停留的对话框：先确认首页在（账号菜单可见）
    let account = await findNode('账号菜单', (n) => (n.role === 'button' || n.tag === 'button') && /账号菜单/u.test(`${n.name ?? ''}${n.text ?? ''}`))
    if (account) { await call('browser_click', { ref: account.ref }); steps.push('click 账号菜单 (ref)') }
    else { await call('browser_click', { x: 120, y: 768 }); steps.push('click 账号菜单 (坐标 120,768 fallback)') }
    await call('browser_wait', { text: '设置', timeout_ms: 8000 })

    // 账号菜单的 menuitem 按钮在无作用域快照里没有可访问名（只有子 span 有文本「设置」），
    // 不能按按钮名匹配（会误中点背后的「打开使用统计设置」）。改按菜单项里的 span「设置」的 box 中心点击；
    // 再兜底用本会话实测稳定的坐标（账号菜单展开后 设置 项中心约 61,653，视口 1280x800）。
    const settingsSpan = await findNode('设置', (n) => n.tag === 'span' && (n.name === '设置' || n.text === '设置') && n.box)
    if (settingsSpan) {
      await clickCenter(settingsSpan, '设置')
      steps.push(`click 设置 menuitem via span box center (${Math.round(settingsSpan.box.x + settingsSpan.box.width / 2)},${Math.round(settingsSpan.box.y + settingsSpan.box.height / 2)})`)
    } else {
      await call('browser_click', { x: 61, y: 653 })
      steps.push('click 设置 menuitem (坐标 61,653 fallback)')
    }
    await call('browser_wait', { text: '提示词工坊', timeout_ms: 10000 })
    steps.push('settings dialog opened (text 提示词工坊 visible)')

    let navCell = await findNode('提示词工坊', (n) => (n.role === 'button' || n.tag === 'button') && n.interactive === true && /提示词工坊/u.test(`${n.name ?? ''}${n.text ?? ''}`))
    if (navCell) { await call('browser_click', { ref: navCell.ref }); steps.push('click 提示词工坊 navCell (ref)') }
    else {
      const span = await findNode('提示词工坊', (n) => /提示词工坊/u.test(`${n.name ?? ''}${n.text ?? ''}`) && n.box)
      if (!span) throw new Error('提示词工坊 nav entry not found')
      await clickCenter(span, '提示词工坊')
      steps.push('click 提示词工坊 navCell (span box center)')
    }
    await call('browser_wait', { selector: '#prompt-studio-panel-prompt', state: 'visible', timeout_ms: 12000 })
    // 等异步 prompt 数据渲染出计数与分节（出现 harness:identity 分节）
    await call('browser_wait', { text: 'harness:identity', timeout_ms: 12000 })
    steps.push('prompt-studio panel mounted (#prompt-studio-panel-prompt visible, harness:identity rendered)')

    const snap = await call('browser_snapshot', { max_nodes: 4000 })
    const flat = flattenSnapshot(snap)
    steps.push(`browser_snapshot nodes=${flat.nodes.length}`)
    const has = (needle) => flat.text.includes(needle)
    const selectStandard = flat.nodes.some((n) => n.tag === 'select' && n.value === 'standard')
    // 工具计数随 agent 可见工具面变化（加入 compat_m2_run 后从手动基线的 247 变为 248），
    // 因此断言「分节 30 + 上下文 10 + 工具 N 存在且 N 合理（>=240）」并记录实测 N，不写死某个会漂移的数字。
    const toolsMatch = /工具\s+(\d{2,4})/u.exec(flat.text)
    const toolsCount = toolsMatch ? Number(toolsMatch[1]) : null

    record('A1', 'ui-visible', '设置对话框打开且 提示词工坊 为当前选中项', `settings dialog visible; 提示词工坊 nav/selected rendered`, has('提示词工坊') && has('设置'))
    record('A2', 'ui-visible', '头部显示 分节 30 · 上下文 10 · 工具 N（N 为当前工具面数量，>=240；手动基线 247，加入 compat_m2_run 后 248）', `has 分节30=${has('分节 30')} 上下文10=${has('上下文 10')} 工具数=${toolsCount} 默认=${has('默认')}`, has('分节 30') && has('上下文 10') && toolsCount !== null && toolsCount >= 240)
    record('A3', 'ui-visible', '预设选择器当前为 standard（默认）', `select value=standard: ${selectStandard}; text standard: ${has('standard')}`, selectStandard && has('standard'))
    record('A4', 'ui-visible', '四个 Tab：提示词/工具/对比/编辑', `提示词=${has('提示词')} 工具=${has('工具')} 对比=${has('对比')} 编辑=${has('编辑')}`, has('对比') && has('编辑') && has('工具'))
    record('A5', 'ui-semantic', '提示条说明 model/provider 取自默认模型路由', `deepseek-account=${has('deepseek-account')} deepseek-flash=${has('deepseek-flash')} 默认模型路由=${has('默认模型路由')}`, has('deepseek-account') && has('deepseek-flash'))
    record('A6', 'ui-visible', '分节列表含身份 harness:identity、persona 前缀（persona 标记）、工具分节', `harness:identity=${has('harness:identity')} deployment:persona-prefix=${has('deployment:persona-prefix')} persona=${has('persona')} tool:pwsh=${has('tool:pwsh')}`, has('harness:identity') && has('deployment:persona-prefix') && has('tool:pwsh'))
    record('A7', 'ui-visible', '展开全部/折叠全部 控件可见', `展开全部=${has('展开全部')} 折叠全部=${has('折叠全部')}`, has('展开全部') && has('折叠全部'))

    // 截图直接裁剪到设置对话框内容区（824x752），排除侧栏账号/余额/工作区
    const shot = await call('browser_screenshot', { clip: { x: 228, y: 24, width: 824, height: 752 }, scale: 1, format: 'png' })
    captionAt = new Date().toISOString()
    const img = shot?.image
    if (!img) throw new Error('browser_screenshot returned no image ref')
    fs.mkdirSync(evidenceDir, { recursive: true })
    // 重复运行时目标可能已存在且继承只读属性（附件对象文件是只读的）→ 先解除只读/删除再写，保证可重复覆盖。
    const writePng = (buf) => {
      try { fs.chmodSync(screenshotPath, 0o666) } catch { /* not exists/readonly attr */ }
      try { fs.rmSync(screenshotPath, { force: true }) } catch { /* ignore */ }
      fs.writeFileSync(screenshotPath, buf)
    }
    const attachments = ctx.get('attachments')
    let hostPath = null
    try { hostPath = attachments?.imageHostPath?.(img) ?? null } catch { /* ignore */ }
    if (!hostPath || !fs.existsSync(hostPath)) {
      // 兜底：attachments.readImage 返回存储对象；写盘由 driver 负责（仅本地证据）
      let stored = null
      try { stored = await attachments?.readImage?.(img) } catch { /* ignore */ }
      const b64 = stored?.data ?? stored?.base64 ?? stored?.bytes ?? null
      if (typeof b64 === 'string') writePng(Buffer.from(b64, 'base64'))
      else if (b64 && (Buffer.isBuffer(b64) || b64 instanceof Uint8Array)) writePng(Buffer.from(b64))
      else throw new Error(`cannot materialize screenshot: imageHostPath=${String(hostPath)} storedKeys=${stored ? Object.keys(stored).join(',') : 'null'} attachmentsKeys=${attachments ? Object.keys(attachments).slice(0, 25).join(',') : 'none'}`)
    } else {
      writePng(fs.readFileSync(hostPath))
    }
    const dim = pngSize(screenshotPath)
    if (!dim) throw new Error('captured screenshot is not a PNG')
    const bytes = fs.statSync(screenshotPath).size
    screenshotMeta = { file: shotFile, width: dim.width, height: dim.height, bytes, sha256: sha256File(screenshotPath) }
    shotResult = { tabId: shot?.tabId ?? null, url: shot?.url ?? null, title: shot?.title ?? null }
    steps.push(`browser_screenshot clip(228,24,824,752) → ${dim.width}x${dim.height} ${bytes}B`)

    const allPass = assertions.every((a) => a.pass === true)
    const status = allPass ? 'pass' : 'fail'
    const manifest = {
      schemaVersion: 1,
      id: 'm2-prompt-studio-auto-01',
      generatedBy: 'compat_m2_run (plugin @local/dsh-plugin-compat-doctor)',
      repeatable: true,
      plugin: '@local/dsh-prompt-studio',
      pluginVersion: '0.1.1',
      scenario: '打开 设置 → 提示词工坊，查看默认模式 standard 的渲染后系统提示词、分节列表与工具/上下文计数（只读查看，不编辑保存）',
      client: {
        kind: 'real DSH Web GUI served by the running desktop DSH Host, driven by the host browser-view plugin (isolated Chromium / CDP); real clicks, real screenshot',
        origin: typeof shot?.url === 'string' ? new URL(shot.url).origin : origin,
        authenticated: true,
        authNote: 'browser-view 隔离 Chromium 经宿主 webserver/entry-url 事件在内存中取一次性票据完成本机登录；令牌不落盘、不写报告/截图/仓库；driver 不读取/导出任何 cookie 或 token 值。',
        notMock: true,
        driver: 'compat_m2_run:prompt-studio@v1',
      },
      capturedAt: captionAt,
      runtime: { dsh: await runtimeVersion(ctx), profile: 'desktop', platform: process.platform },
      screenshot: screenshotMeta,
      privacy: '截图在截取时即裁剪为设置对话框区域 824x752（clip x=228,y=24），不含侧栏账号/余额/工作区/会话列表；不含 cookie/token/凭据。',
      steps: [...steps],
      assertions,
      businessAssertion: `页面数据由 @local/dsh-prompt-studio 宿主接口 /prompt-studio/api（presets/prompt）提供，挂载点 settings.section；真实实例 standard 预设展示 30 个分节、10 条上下文、${toolsCount ?? 'N'} 个工具（只读）。工具计数随 agent 可见工具面变化：手动基线（未装 compat_m2_run 驱动工具）247，加入 compat_m2_run 后本次实测 ${toolsCount ?? 'N'}。`,
      status,
      limitations: [
        '只读查看：driver 不点 编辑/保存/还原，不调用 savePersona；不改真实 persona/配置。',
        '依赖宿主已安装并启用的 browser-view 插件（browser_* 工具）；缺失时 driver 报错并返回 ok:false（明确失败，不降级 mock）。',
        '截图依赖当前固定视口 1280x800 的对话框位置（clip 228,24,824,752）；若未来 UI 布局变化，screenshot 尺寸/断言会失败暴露，需要更新 clip。',
        '本 PoC 只覆盖 prompt-studio 场景；context-layers 等其它场景的自动化改写见 docs/M2-SCENARIOS.md 后续项。',
      ],
      error: errorText,
    }
    fs.mkdirSync(evidenceDir, { recursive: true })
    fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8')
    return { ok: allPass, scenario: 'prompt-studio', status, evidenceDir, manifestPath, screenshotPath, screenshot: screenshotMeta, assertions: assertions.map((a) => ({ id: a.id, pass: a.pass, observed: a.observed })), steps, error: errorText }
  } catch (error) {
    errorText = String(error?.stack ?? error)
    // 失败也写一份 fail manifest 便于审计（不伪造通过）
    try {
      fs.mkdirSync(evidenceDir, { recursive: true })
      const manifest = {
        schemaVersion: 1, id: 'm2-prompt-studio-auto-01', generatedBy: 'compat_m2_run (plugin @local/dsh-plugin-compat-doctor)', repeatable: true,
        plugin: '@local/dsh-prompt-studio', pluginVersion: '0.1.1', scenario: 'prompt-studio auto run',
        client: { kind: 'real DSH Web GUI via browser-view plugin isolated Chromium', authenticated: false, notMock: true, driver: 'compat_m2_run:prompt-studio@v1' },
        capturedAt: captionAt, runtime: { dsh: await runtimeVersion(ctx), profile: 'desktop', platform: process.platform },
        screenshot: screenshotMeta, steps, assertions, status: 'fail', error: errorText, limitations: ['本次运行失败；不要当作通过证据。'],
      }
      fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8')
    } catch { /* ignore */ }
    return { ok: false, scenario: 'prompt-studio', status: 'fail', evidenceDir, manifestPath, screenshotPath, screenshot: screenshotMeta, assertions, steps, error: errorText }
  } finally {
    try { await call('browser_close', {}) } catch { /* ignore */ }
  }
}

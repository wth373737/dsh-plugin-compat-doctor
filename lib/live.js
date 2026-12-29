/**
 * live 数据采集（在 DSH Host 进程内运行）：全部只读。
 * 只用运行时公开服务面：cordisInspect（Runtime/Config/Tool provider）、pluginManager、
 * tools、clientModules、agentPresets。任何单项失败都记录到 errors，不使整体失败。
 */
function msg(error) {
  return String(error?.message ?? error)
}

export async function collectLive(ctx, { agent, signal } = {}) {
  const out = {
    available: true, mode: 'live', errors: [],
    runtimeVersion: null, runtimeSource: null,
    rows: null, rowsSource: null,
    configs: null, configsComplete: false, configsSource: null,
    tools: null, toolsSource: null, toolsScoped: null,
    clientGraph: null, clientGraphSource: null,
    agentPresets: null,
  }
  const insp = ctx.get('cordisInspect')

  // Runtime.getVersion
  try {
    if (insp && typeof insp.query === 'function') {
      const data = await insp.query('host', 'Runtime', 'getVersion', {}, undefined, AbortSignal.timeout(5000))
      if (data && typeof data.version === 'string') { out.runtimeVersion = data.version; out.runtimeSource = 'cordisInspect host Runtime.getVersion' }
    }
  } catch (error) { out.errors.push(`Runtime.getVersion: ${msg(error)}`) }

  // rows: pluginManager.listPlugins() → fallback loader.entries()
  try {
    const pm = ctx.get('pluginManager')
    if (pm && typeof pm.listPlugins === 'function') {
      const rows = await pm.listPlugins()
      if (Array.isArray(rows)) { out.rows = rows; out.rowsSource = 'pluginManager.listPlugins()' }
    }
  } catch (error) { out.errors.push(`pluginManager.listPlugins: ${msg(error)}`) }
  if (out.rows === null) {
    try {
      const loader = ctx.get('loader')
      if (loader && typeof loader.entries === 'function') {
        const PHASE = { 0: 'pending', 1: 'loading', 2: 'active', 3: 'failed', 4: null, 5: 'unloading' }
        out.rows = [...loader.entries()].filter((e) => !e.options?.group).map((e) => ({
          entryId: e.id, moduleName: e.options?.name ?? null, enabled: !e.disabled,
          fiberPhase: e.fiber === undefined ? null : (PHASE[e.fiber.state] ?? null),
          patchId: e.options?.id ?? null,
        }))
        out.rowsSource = 'ctx.loader.entries() fallback'
      }
    } catch (error) { out.errors.push(`loader.entries fallback: ${msg(error)}`) }
  }

  // configs: Config.listConfigs paged
  try {
    if (insp && typeof insp.query === 'function') {
      const entries = []
      let offset = 0
      let complete = false
      for (let i = 0; i < 20; i++) {
        const data = await insp.query('host', 'Config', 'listConfigs', { offset, limit: 100 }, undefined, AbortSignal.timeout(10000))
        const page = Array.isArray(data?.entries) ? data.entries : []
        entries.push(...page)
        if (data?.nextOffset === null || data?.nextOffset === undefined || data.nextOffset <= offset || page.length === 0) { complete = true; break }
        offset = data.nextOffset
      }
      out.configs = entries
      out.configsComplete = complete
      out.configsSource = 'cordisInspect host Config.listConfigs (paged 100)'
    }
  } catch (error) { out.errors.push(`Config.listConfigs: ${msg(error)}`) }

  // tools: prefer agent-scoped Tool.listTools; fallback ctx.tools.getAll()
  try {
    let list = null
    let source = null
    if (agent && insp && typeof insp.query === 'function') {
      try {
        const data = await insp.query('host', 'Tool', 'listTools', {}, agent, signal ?? AbortSignal.timeout(10000))
        if (Array.isArray(data?.tools)) { list = data.tools.map((t) => t?.name).filter(Boolean); source = 'cordisInspect host Tool.listTools（agent 可见）'; out.toolsScoped = true }
      } catch (error) { out.errors.push(`Tool.listTools(agent): ${msg(error)}`) }
    }
    if (list === null) {
      const tools = ctx.get('tools')
      if (tools && typeof tools.getAll === 'function') {
        const all = tools.getAll()
        list = all.map((t) => (typeof t === 'string' ? t : t?.name)).filter(Boolean)
        // 无 agent 作用域（如激活后的自动体检）只能拿到 root 视图：它可能不含 agent 作用域/动态注册的工具。
        // 必须把这个事实传给报告层，缺失关键工具只能标 unknown（未确认），不能当 fail 假阴性。
        source = 'ctx.tools.getAll()（unscoped root；非 agent 作用域视图，关键工具缺失只能算未确认）'
        out.toolsScoped = false
      }
    }
    if (list !== null) { out.tools = list; out.toolsSource = source }
  } catch (error) { out.errors.push(`tools list: ${msg(error)}`) }

  // client graph
  try {
    const cm = ctx.get('clientModules')
    if (cm && typeof cm.graph === 'function') {
      const g = cm.graph()
      if (g && Array.isArray(g.entries)) {
        out.clientGraph = { release: g.release ?? null, rev: g.rev ?? null, entries: g.entries.map((e) => ({ id: e.id, rev: e.rev ?? null })) }
        out.clientGraphSource = 'ctx.clientModules.graph()'
      }
    }
  } catch (error) { out.errors.push(`clientModules.graph: ${msg(error)}`) }

  // agent presets list (info only)
  try {
    const ap = ctx.get('agentPresets')
    if (ap && typeof ap.list === 'function') {
      const l = await ap.list()
      if (Array.isArray(l)) out.agentPresets = l.map((p) => ({ id: p?.id ?? p?.name ?? null })).filter((p) => p.id !== null)
    }
  } catch (error) { out.errors.push(`agentPresets.list: ${msg(error)}`) }

  return out
}

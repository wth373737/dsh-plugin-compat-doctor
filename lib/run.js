/**
 * 编排：采集（文件 + live 或快照）→ 探测路由（无凭据 GET）→ 可选 registry 查询 → 装配报告。
 * 只读；持久化由调用方（index.js / 离线脚本）经 store.persistReport 完成。
 */
import { resolveEnv, collectEnvironment } from './collect.js'
import { collectLive } from './live.js'
import { probeRoutes } from './checks/routes.js'
import { probeRegistry } from './registry.js'
import { buildReport, TOOL_VERSION } from './report.js'
import { loadYaml } from './yaml-doc.js'

function msg(error) { return String(error?.message ?? error) }

/**
 * @param {object} p
 * @param {object|null} p.ctx          DSH Host context（在 DSH 内运行时提供）
 * @param {object} p.envOverrides      {dshHome, profileDir, profileName, installDir, dataDir, webUrl}
 * @param {object} p.options           {agent, signal, online, probeRoutes, probeBaseUrl, routeTimeoutMs, guidePaths, includeSelfRoute}
 * @param {object|null} p.snapshot     离线真实 profile 快照（ctx 为空时使用）
 * @param {string} p.trigger           'tool:compat_check' | 'route' | 'offline' ...
 */
export async function runDoctor({ ctx = null, envOverrides = {}, options = {}, snapshot = null, trigger = 'tool', fetchImpl = globalThis.fetch } = {}) {
  const startedAt = Date.now()
  const env = resolveEnv(envOverrides)
  const files = collectEnvironment({ env, options: { ...options, includeSelfRoute: ctx !== null } })
  let live
  let runtime
  if (ctx) {
    live = await collectLive(ctx, { agent: options.agent, signal: options.signal })
    runtime = { version: live.runtimeVersion ?? null, source: live.runtimeSource ?? 'cordisInspect' }
  } else if (snapshot) {
    live = {
      available: true, mode: 'snapshot',
      errors: Array.isArray(snapshot.errors) ? snapshot.errors : [],
      rows: snapshot.rows ?? null, rowsSource: snapshot.rowsSource ?? 'snapshot（真实运行 profile 只读采集）',
      configs: snapshot.configs ?? null, configsComplete: snapshot.configsComplete !== false, configsSource: snapshot.configsSource ?? 'snapshot',
      tools: snapshot.tools ?? null, toolsSource: snapshot.toolsSource ?? 'snapshot',
      clientGraph: snapshot.clientGraph ?? null, clientGraphSource: snapshot.clientGraphSource ?? null,
      agentPresets: snapshot.agentPresets ?? null,
    }
    runtime = { version: snapshot.runtimeVersion ?? options.runtimeVersion ?? null, source: snapshot.runtimeSource ?? 'snapshot' }
  } else {
    live = { available: false, mode: 'files-only', errors: [], reason: 'no ctx and no snapshot' }
    runtime = { version: options.runtimeVersion ?? env.runtimeVersion ?? null, source: 'options' }
  }

  // ---- routes probe（无凭据 GET；不跟随重定向）----
  let routesProbe = null
  let routeSkipReason = null
  const baseUrl = options.probeBaseUrl ?? snapshot?.webUrl ?? env.webUrl ?? null
  if (options.probeRoutes === false) {
    routeSkipReason = '调用方显式关闭路由探测（probeRoutes:false）'
  } else if (!ctx && snapshot?.routesProbe) {
    routesProbe = snapshot.routesProbe
  } else if (baseUrl && Array.isArray(files.routeCatalog) && files.routeCatalog.length > 0) {
    try {
      routesProbe = await probeRoutes({ baseUrl, routes: files.routeCatalog, timeoutMs: options.routeTimeoutMs ?? 4000, fetchImpl })
    } catch (error) { routeSkipReason = `路由探测失败: ${msg(error)}` }
  } else {
    routeSkipReason = !baseUrl ? '没有可用的 webUrl（DSH_WEB_URL / webServer.getOrigin）' : '没有可探测的已知路由'
  }

  // ---- 可选 registry 候选 ----
  let registry = null
  let registryError = null
  if (options.online === true) {
    try {
      registry = await probeRegistry({ installed: files.installed, runtimeVersion: runtime.version, fetchImpl, timeoutMs: options.registryTimeoutMs ?? 4000 })
    } catch (error) { registryError = msg(error) }
  }

  const collectedAt = new Date().toISOString()
  const report = buildReport({
    env, runtime, files, live, routesProbe, registry,
    meta: {
      toolVersion: TOOL_VERSION, collectedAt, durationMs: Date.now() - startedAt,
      source: ctx ? (snapshot?.mode ?? 'live') : snapshot ? (snapshot.mode ?? 'real-profile-snapshot') : 'files-only',
      trigger,
    },
  })
  if (routeSkipReason) report.routeProbeSkipReason = routeSkipReason
  if (registryError) report.registryError = registryError
  report.filesSummary = {
    manifestPath: files.manifestPath ?? null, patchPath: files.patchPath ?? null,
    workspacePath: files.workspacePath ?? null, lockPath: files.lockPath ?? null,
    runtimePresets: files.runtimePresets.map((p) => ({ file: p.file, patchRowId: p.patchRowId, topLevelCount: p.topLevelIds.length })),
    docsScanned: files.docs.length, sourcesScanned: files.sources.length,
    sourcePlugins: [...new Set(files.sources.map((s) => s.plugin))],
    smokeManifests: files.smokeManifests.map((m) => ({ plugin: m.plugin, tools: m.smoke?.tools?.length ?? 0, routes: m.smoke?.routes?.length ?? 0 })),
    upgradeGuide: files.upgradeGuide ? files.upgradeGuide.path : null,
    agentsMd: files.agentsMdText ? true : false,
    yamlFrom: (() => { try { return loadYaml()?.from ?? null } catch { return null } })(),
  }
  return { report, env, files }
}

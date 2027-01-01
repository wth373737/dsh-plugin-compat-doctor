/**
 * dsh-plugin-compat-doctor — DSH 兼容体检器（v0.1，全部只读）。
 *
 * 给什么：
 *   - 工具：compat_status / compat_check / compat_report
 *   - 路由：GET /compat-doctor/api?mode=health|status|check|report|history
 *   - 报告：只写 $DSH_HOME/dsh-plugin-compat-doctor/（latest.json / latest.md / reports/ / history.json）
 * 不做什么（硬性）：
 *   - 不改真实 profile、不写 node_modules、不安装/升级/禁用插件、不授予豁免、不读凭据、不自动修。
 * 版本声明：engines.dsh = ">=0.3.0-rc.5 <0.4.0-0"（0.3.0-rc.5 实测；0.4 只做静态就绪提示）。
 */
import fs from 'node:fs'
import path from 'node:path'
import { runDoctor } from './lib/run.js'
import { resolveEnv } from './lib/collect.js'
import { renderMarkdown } from './lib/report.js'
import { persistReport, readLatestReport, readLatestMarkdown, readHistory } from './lib/store.js'
import { loadBuiltinKB, ensureQueueState, defaultQueueState, loadQueueState, saveQueueState, loadRegistrySnapshot, saveCatalog, versionPaths } from './lib/versions/store.js'
import { buildVersionView, findVersionDetail, compactVersionList } from './lib/versions/service.js'
import { DEFAULT_REGISTRY_TTL_MS, DEFAULT_REGISTRY_TIMEOUT_MS, refreshRegistryIfStale, refreshRegistryAndCatalog, initializeVersionStoreOnActivate } from './lib/versions/refresh.js'
import { runPromptStudioScenario } from './lib/m2/driver.js'
import { runSettingsScenario, runChatLiteScenario, listScenarios, ALL_SCENARIO_IDS, SETTINGS_SCENARIOS } from './lib/m2/scenarios.js'
import { planAdaptation, loadTargetKB, SUPPORTED_TARGET } from './lib/adaptation/engine.js'
import { applyQueueAction, compactVersionView, QUEUE_OPS } from './lib/versions/actions.js'
import { checkWriteRequest, readJsonBody, WRITE_HEADER, WRITE_ACTIONS } from './lib/versions/http.js'

export const name = 'compat-doctor'
// webServer 必须在 inject 里：apply 执行时若 webServer 尚未就绪，ctx.get('webServer') 为 undefined，
// 路由就注册不上（表现：带 cookie 也 404）。tools 是工具注册所必需；其余服务均用 ctx.get() 可选探测。
export const inject = ['tools', 'webServer']

const PLUGIN = '@local/dsh-plugin-compat-doctor'
const VERSION = '0.1.1'

function resolveConfig(config = {}) {
  return {
    persist: config.persist !== false,
    routeProbe: config.routeProbe !== false,
    online: config.online === true,
    reportDir: typeof config.reportDir === 'string' && config.reportDir.length > 0 ? config.reportDir : null,
    probeBaseUrl: typeof config.probeBaseUrl === 'string' && config.probeBaseUrl.length > 0 ? config.probeBaseUrl : null,
    // 安装/激活后在真实进程内自动跑一次只读体检（live 模式可拿到 clientModules.graph 等只有进程内才有的数据）。
    // 只写自己的报告目录；默认关闭，由本插件自己的 cordis.patch.yml 开启。
    runOnActivate: config.runOnActivate === true,
    // M5：registry 快照 TTL（默认 6 小时）与单次探测超时（默认 9 秒）；可按 config 覆盖，单测直接注入。
    registryTtlMs: Number.isFinite(Number(config.registryTtlMs)) && Number(config.registryTtlMs) > 0 ? Number(config.registryTtlMs) : DEFAULT_REGISTRY_TTL_MS,
    registryTimeoutMs: Number.isFinite(Number(config.registryTimeoutMs)) && Number(config.registryTimeoutMs) > 0 ? Number(config.registryTimeoutMs) : DEFAULT_REGISTRY_TIMEOUT_MS,
  }
}

function dataDirOf(env, cfg) {
  return cfg.reportDir ?? env.dataDir ?? null
}

/**
 * 真实 Host 进程里不一定有 DSH_PROFILE_DIR / DSH_PROFILE 环境变量（实测：有 DSH_HOME，但 profileName/profileDir 为 null）。
 * 从运行时公开服务里拿 profile 位置：
 *   - configEditor.documentPath → <profileDir>/cordis.patch.yml（官方 ConfigEditor getter）
 *   - profileContext.patchPath → 同上；profileContext.dir 兜底
 * 拿不到返回 null（不猜）。
 */
function detectProfileDirFromCtx(ctx) {
  try {
    const ce = ctx.get('configEditor')
    const p = ce?.documentPath
    if (typeof p === 'string' && p.length > 0) return path.dirname(p)
  } catch { /* ignore */ }
  try {
    const pc = ctx.get('profileContext')
    if (typeof pc?.patchPath === 'string' && pc.patchPath.length > 0) return path.dirname(pc.patchPath)
  } catch { /* ignore */ }
  try {
    const pc = ctx.get('profileContext')
    if (typeof pc?.dir === 'string' && pc.dir.length > 0) return pc.dir
  } catch { /* ignore */ }
  return null
}

function compactSummary(report) {
  return {
    status: report.summary.status,
    counts: report.summary.counts,
    runtime: report.runtime.version,
    collectedAt: report.collectedAt,
    source: report.source,
    blockers: report.blockers.map((b) => ({ id: b.id, title: b.title, summary: b.summary })),
    warnings: report.warnings.map((w) => ({ id: w.id, title: w.title, summary: w.summary })),
    unknowns: report.unknowns.map((u) => ({ id: u.id, title: u.title, summary: u.summary })),
    skipped: report.skipped.map((s) => ({ id: s.id, title: s.title, summary: s.summary })),
    needsRestart: report.needsRestart,
  }
}

export function apply(ctx, config = {}) {
  const cfg = resolveConfig(config)
  let inflight = null

  function writeDiagnostic(env, tag, detail) {
    try {
      const dir = dataDirOf(env, cfg)
      if (!dir) return
      fs.mkdirSync(dir, { recursive: true })
      fs.writeFileSync(path.join(dir, tag), detail, 'utf8')
    } catch { /* ignore */ }
  }

  async function doCheck({ online = false, probeRoutes = true, trigger = 'tool:compat_check', agent = undefined, signal = undefined } = {}) {
    const env = resolveEnv(cfg.reportDir ? { dataDir: cfg.reportDir } : {})
    try {
      const envOverrides = {}
      if (cfg.reportDir) envOverrides.dataDir = cfg.reportDir
      // 真实 Host 里 DSH_PROFILE_DIR 可能缺失：从 ctx 服务推断 profileDir（失败不猜）。
      if (!env.profileDir && ctx) {
        const detected = detectProfileDirFromCtx(ctx)
        if (detected) {
          envOverrides.profileDir = detected
          env.profileDir = detected
          env.profileName = path.basename(detected)
        }
      }
      let baseUrl = cfg.probeBaseUrl ?? env.webUrl ?? null
      if (!baseUrl) {
        try { baseUrl = ctx.get('webServer')?.getOrigin?.() ?? null } catch { /* ignore */ }
      }
      if (!env.webUrl && baseUrl) envOverrides.webUrl = baseUrl
      const doctorResult = await runDoctor({
        ctx,
        envOverrides,
        options: {
          agent, signal,
          online: online || cfg.online === true,
          probeRoutes: probeRoutes !== false && cfg.routeProbe !== false,
          probeBaseUrl: baseUrl ?? undefined,
        },
        trigger,
      })
      const report = doctorResult.report
      const markdown = renderMarkdown(report)
      let outputs = null
      if (cfg.persist) {
        try {
          outputs = persistReport({ dataDir: dataDirOf(env, cfg), report, markdown })
        } catch (error) {
          outputs = { persisted: false, error: String(error?.message ?? error) }
        }
      } else {
        outputs = { persisted: false, reason: 'config.persist=false' }
      }
      report.outputs = outputs
      // 成功时清掉上一次的诊断错误（含上次 activate 失败留下的），避免误导。
      try {
        const dir = dataDirOf(env, cfg)
        if (dir) {
          fs.rmSync(path.join(dir, 'last-error.txt'), { force: true })
          fs.rmSync(path.join(dir, 'last-activate-error.txt'), { force: true })
        }
      } catch { /* ignore */ }
      return { report, markdown, outputs }
    } catch (error) {
      // 把完整 stack 写进自己的数据目录（绝不写 profile / 不含凭据），便于真实环境排障。
      writeDiagnostic(env, 'last-error.txt', `at=${new Date().toISOString()}\ntrigger=${trigger}\nmessage=${String(error?.message ?? error)}\nstack:\n${String(error?.stack ?? error)}\n`)
      throw error
    }
  }

  function exclusive(fn) {
    if (inflight !== null) return inflight
    inflight = Promise.resolve().then(fn).finally(() => { inflight = null })
    return inflight
  }

  function latest() {
    const env = resolveEnv(cfg.reportDir ? { dataDir: cfg.reportDir } : {})
    const dataDir = dataDirOf(env, cfg)
    const report = readLatestReport(dataDir)
    return { dataDir, report }
  }

  /* ------------------------------ tools ------------------------------ */

  const statusTool = {
    name: 'compat_status',
    description: '兼容体检器状态：读取最近一次只读体检的摘要（总判定 / 阻断 / 警告 / needsRestart）。hasReport=false 表示还没跑过，请调 compat_check。传入 {refresh:true} 会先重新体检。只读。',
    parameters: {
      type: 'object',
      properties: {
        refresh: { type: 'boolean', description: 'true 时先重新运行一次只读体检再返回摘要。' },
      },
      additionalProperties: false,
    },
    output: { schema: { type: 'object' }, render: (_args, value) => [{ type: 'text', text: JSON.stringify(value, null, 2) }] },
    async execute(args = {}, exec = {}) {
      if (args?.refresh === true) {
        const { report, outputs } = await exclusive(() => doCheck({ online: false, trigger: 'tool:compat_status(refresh)', agent: exec.agent, signal: exec.signal }))
        return { ok: true, hasReport: true, refreshed: true, plugin: PLUGIN, version: VERSION, readOnly: true, ...compactSummary(report), outputs }
      }
      const { dataDir, report } = latest()
      if (!report) return { ok: true, hasReport: false, plugin: PLUGIN, version: VERSION, readOnly: true, dataDir, hint: '还没有历史报告；调用 compat_check 运行一次只读体检。' }
      return { ok: true, hasReport: true, refreshed: false, plugin: PLUGIN, version: VERSION, readOnly: true, dataDir, ...compactSummary(report) }
    },
  }

  const checkTool = {
    name: 'compat_check',
    description: '运行一次只读兼容体检（管线 A 版本声明/overrides/lock；B1 patch id；B2 preset 漂移；B3 Client 入表；B4 工具面；B5 路由 401；B6/B7 0.4 就绪提示；C1 live 状态）。不修改 profile、不安装/升级/豁免、不读凭据。返回摘要，完整报告写入 $DSH_HOME/dsh-plugin-compat-doctor/（latest.json/latest.md）。',
    parameters: {
      type: 'object',
      properties: {
        online: { type: 'boolean', description: 'true 时额外只读查询 npm registry 的更新候选（默认 false，离线）。' },
        probeRoutes: { type: 'boolean', description: 'false 时跳过无凭据 GET 路由探测（默认 true）。' },
      },
      additionalProperties: false,
    },
    output: { schema: { type: 'object' }, render: (_args, value) => [{ type: 'text', text: JSON.stringify(value, null, 2) }] },
    isConcurrencySafe: () => true,
    async execute(args = {}, exec = {}) {
      const { report, outputs } = await exclusive(() => doCheck({ online: args?.online === true, probeRoutes: args?.probeRoutes !== false, trigger: 'tool:compat_check', agent: exec.agent, signal: exec.signal }))
      return {
        ok: true, tool: 'compat_check', plugin: PLUGIN, version: VERSION, readOnly: true,
        ...compactSummary(report),
        checks: report.checks.map((c) => ({ id: c.id, title: c.title, status: c.status, summary: c.summary })),
        outputs,
        note: '这是只读体检；未修改真实 profile、未安装/升级、未授予豁免。完整细节见 latest.md / latest.json。unknown/skip 不等于通过。',
      }
    },
  }

  const reportTool = {
    name: 'compat_report',
    description: '读取兼容体检报告：format=summary（默认，摘要）| markdown（中文 Markdown 原文）| json（完整结构化报告）| history（历史索引）。只读。',
    parameters: {
      type: 'object',
      properties: {
        format: { type: 'string', enum: ['summary', 'markdown', 'json', 'history'], description: '输出格式，默认 summary。' },
        limit: { type: 'integer', description: 'history 时返回的最大条数（默认 10）。' },
      },
      additionalProperties: false,
    },
    output: { schema: { type: 'object' }, render: (_args, value) => [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value, null, 2) }] },
    async execute(args = {}) {
      const format = args?.format ?? 'summary'
      const env = resolveEnv(cfg.reportDir ? { dataDir: cfg.reportDir } : {})
      const dataDir = dataDirOf(env, cfg)
      if (format === 'history') {
        const history = readHistory(dataDir)
        return { ok: true, format: 'history', dataDir, total: history.length, items: history.slice(0, Math.max(1, Math.min(100, Number(args?.limit) || 10))) }
      }
      const report = readLatestReport(dataDir)
      if (!report) return { ok: false, error: '还没有报告；先调用 compat_check 运行一次只读体检。', dataDir }
      if (format === 'markdown') return readLatestMarkdown(dataDir) ?? renderMarkdown(report)
      if (format === 'json') return { ok: true, format: 'json', dataDir, report }
      return { ok: true, format: 'summary', dataDir, ...compactSummary(report), reportFiles: { latestJson: dataDir ? `${dataDir}/latest.json` : null, latestMarkdown: dataDir ? `${dataDir}/latest.md` : null } }
    },
  }

  /**
   * M1：列出版本目录（catalog）与本地队列（queue），并给出弹窗决策结果。
   * @param args { refresh?: boolean, version?: string }
   * @param opts { persist?: boolean }  GET mode=versions 用 persist:false：纯读（不写 queue/catalog、不联网），
   *              仅从现有 registry 快照/队列在内存里计算同一视图；工具与刷新 action 才落盘。
   */
  async function versionViewFor(args = {}, { persist = true } = {}) {
    const env = resolveEnv(cfg.reportDir ? { dataDir: cfg.reportDir } : {})
    const dataDir = dataDirOf(env, cfg)
    const kb = loadBuiltinKB()
    // 纯读路径连默认 queue.json 都不创建；只有写/工具路径才 ensure。
    let state = dataDir ? (persist ? ensureQueueState(dataDir) : loadQueueState(dataDir)) : defaultQueueState()
    // 当前真实运行时（只读 cordisInspect；失败则退回 state.currentRuntime / null）
    let runtimeVersion = null
    try {
      const insp = ctx.get('cordisInspect')
      if (insp && typeof insp.query === 'function') {
        const data = await insp.query('host', 'Runtime', 'getVersion', {}, undefined, AbortSignal.timeout(4000))
        if (typeof data?.version === 'string') runtimeVersion = data.version
      }
    } catch { /* keep null */ }
    if (persist && runtimeVersion && dataDir && state.currentRuntime !== runtimeVersion) {
      try {
        state = { ...state, currentRuntime: runtimeVersion }
        saveQueueState(dataDir, state)
      } catch { /* ignore */ }
    }
    let registrySnapshot = dataDir ? loadRegistrySnapshot(dataDir) : null
    const refreshInfo = { attempted: false, ok: false, error: null }
    if (args?.refresh === true) {
      // 工具 compat_versions{refresh:true}：显式强制刷新（仍走有界超时与失败保留旧快照）。
      const result = await refreshRegistryIfStale({
        dataDir,
        snapshot: registrySnapshot,
        force: true,
        fetchImpl: globalThis.fetch,
        timeoutMs: cfg.registryTimeoutMs,
        ttlMs: cfg.registryTtlMs,
      })
      registrySnapshot = result.snapshot
      refreshInfo.attempted = result.attempted
      refreshInfo.ok = result.ok
      refreshInfo.error = result.error
    }
    const view = buildVersionView({ kb, registrySnapshot, state, runtimeVersion })
    if (persist && dataDir) {
      try {
        saveCatalog(dataDir, { schemaVersion: 1, generatedAt: new Date().toISOString(), baseline: view.baseline, lastAdapted: view.lastAdapted, registry: view.registry, summary: view.summary, prompt: view.prompt, versions: view.versions })
      } catch { /* ignore */ }
    }
    return { dataDir, kb, state, registrySnapshot, view, refreshInfo, runtimeVersion }
  }

  const versionsTool = {
    name: 'compat_versions',
    description: 'M1 版本元数据与待处理队列（只读）：列出所有已知 DSH 版本（内置结构化知识库 + 可选 npm registry 只读候选），标注 channel/publishedAt/重要变更摘要/升级指南条数/包文档，以及本地队列状态（lastAdapted、unknown/seen/skipped/adapting/adapted/failed）与弹窗决策（仅 unseen 且 > lastAdapted 才自动弹）。传 refresh:true 只读查询 npm registry；传 version 查看单版本详情。只写自己的数据目录；不改 profile、不安装 0.4。',
    parameters: {
      type: 'object',
      properties: {
        refresh: { type: 'boolean', description: 'true 时只读 GET npm registry 的 @deepseek-ai/dsh 元数据并更新本地 registry-snapshot.json（默认 false，用缓存/内置 KB）。' },
        version: { type: 'string', description: '可选：查看单个版本的结构化详情（release notes 分节、importantChanges、28 条升级指南摘要/affects/出处、包文档摘要）。' },
      },
      additionalProperties: false,
    },
    output: { schema: { type: 'object' }, render: (_args, value) => [{ type: 'text', text: JSON.stringify(value, null, 2) }] },
    isConcurrencySafe: () => true,
    async execute(args = {}) {
      try {
        const ctxOut = await versionViewFor(args)
        const paths = ctxOut.dataDir ? versionPaths(ctxOut.dataDir) : null
        const outputs = { dataDir: ctxOut.dataDir, versionsDir: paths?.dir ?? null, queuePath: paths?.queue ?? null, catalogPath: paths?.catalog ?? null, registrySnapshotPath: paths?.registrySnapshot ?? null }
        if (typeof args?.version === 'string' && args.version.length > 0) {
          const detail = findVersionDetail({ kb: ctxOut.kb, registrySnapshot: ctxOut.registrySnapshot, state: ctxOut.state, version: args.version })
          if (detail === null) return { ok: false, tool: 'compat_versions', error: `版本 ${args.version} 不在已知 catalog 中（可用 compat_versions {refresh:true} 拉取 registry 候选）`, ...outputs }
          return { ok: true, tool: 'compat_versions', readOnly: true, detail, registryRefresh: ctxOut.refreshInfo, ...outputs, note: 'detail 含 release notes 分节与升级指南条目摘要（guideZh 正文只给节选/路径/出处）；完整原始文档在 020/_research。' }
        }
        return {
          ok: true, tool: 'compat_versions', plugin: PLUGIN, version: VERSION, readOnly: true,
          ...ctxOut.view,
          // 输出只列 baseline + 候选（+ 已 adapted）；全部版本（含低于基线的 50+ 历史版本）在 catalog.json
          versions: compactVersionList(ctxOut.view.versions, ctxOut.view.lastAdapted),
          allVersionsCount: ctxOut.view.versions.length,
          registryRefresh: ctxOut.refreshInfo,
          outputs,
          note: 'M1 只读工具：列 catalog/queue 与弹窗决策；不改队列状态（状态迁移留给 M3/M4 及后续写工具）。skipped/pending 是待处理队列，可随时回来处理；只有 unseen 且 > lastAdapted 的版本才会自动弹出，同一进程只弹一次（createPromptGate）。refresh:true 仅只读查询 npm metadata。',
        }
      } catch (error) {
        return { ok: false, tool: 'compat_versions', error: String(error?.message ?? error) }
      }
    },
  }

  /**
   * M2 可重复真实 UI 场景执行器（PoC）：由插件驱动宿主已注册的 browser_* 工具（browser-view 隔离 Chromium，
   * 经宿主一次性内存票据登录 loopback Web GUI），真实点击并裁剪截图，写本地 docs/m2-evidence/auto-<scenario>/（gitignored）。
   * 只读页面；不保存 persona/不发消息/不落 cookie/token。
   */
  const m2Tool = {
    name: 'compat_m2_run',
    description: `M2 真实界面场景自动执行器（场景注册表，可重复）：用插件驱动宿主 browser_* 工具打开本机真实 DSH Web GUI，自动点击只读场景、校验 UI 文字、裁剪保存截图与 manifest 到本地 docs/m2-evidence/auto-<id>/（.gitignore，不入库），返回断言摘要。可用场景：${ALL_SCENARIO_IDS.join(', ')}。全部只读：不点保存/发送/删除/导入导出/显示令牌/启动模型，不改 persona/配置，不落 cookie/token。`,
    parameters: { type: 'object', properties: { scenario: { type: 'string', enum: ALL_SCENARIO_IDS, description: `场景 id（默认 prompt-studio）：${ALL_SCENARIO_IDS.join(' | ')}` }, outDir: { type: 'string', description: '可选：证据输出目录（默认插件目录 docs/m2-evidence/auto-<id>）。' } }, additionalProperties: false },
    output: { schema: { type: 'object' }, render: (_args, value) => [{ type: 'text', text: JSON.stringify(value, null, 2) }] },
    isConcurrencySafe: () => false,
    async execute(args = {}, exec = {}) {
      try {
        const scenario = args?.scenario ?? 'prompt-studio'
        if (!ALL_SCENARIO_IDS.includes(scenario)) return { ok: false, error: `unsupported scenario: ${String(scenario)}; available: ${ALL_SCENARIO_IDS.join(', ')}` }
        const outDir = typeof args?.outDir === 'string' && args.outDir.length > 0 ? args.outDir : undefined
        if (scenario === 'prompt-studio') return await runPromptStudioScenario({ ctx, exec, outDir })
        if (scenario === 'chat-lite') return await runChatLiteScenario({ ctx, exec, outDir })
        const def = SETTINGS_SCENARIOS.find((s) => s.id === scenario)
        return await runSettingsScenario({ ctx, exec, scenario: def, outDir })
      } catch (error) {
        return { ok: false, error: String(error?.stack ?? error) }
      }
    },
  }

  /**
   * M3 只读适配规划（离线骨架）：输入 0.4.0-rc.1 KB（28 条指南）+ data/adaptation/plugin-repos.json 映射，
   * 只读扫描本地插件源码，生成 per-plugin plan（引导 id/出处/文件/符号/风险）。仅内存预演 codemod，绝不写任何插件文件。
   */
  const adaptationTool = {
    name: 'compat_plan_adaptation',
    description: 'M3 自动适配引擎（只读规划骨架）：读内置 0.4.0-rc.1 版本 KB（28 条升级指南+release notes）与插件仓库映射，只读扫描源码生成 per-plugin adaptation plan（每条 proposedChange/manualReview/uncertain 引用 guide id/源文件行号/文件/符号/风险）；对 ctx.on/once 布尔第三参数、关联服务键 .→:、timer→std:timer 做内存 codemod 预演给出 before/after；高风险/不确定项停下交人工。绝不改真实插件文件、不安装 0.4；可选按 plugin 过滤。',
    parameters: { type: 'object', properties: { plugin: { type: 'string', description: '可选：只看某个插件（名称，如 dsh-plugin-explainer 或 @local/dsh-prompt-studio）；不传返回全部插件摘要。' }, targetVersion: { type: 'string', description: '目标版本（内置 KB 当前仅支持 0.4.0-rc.1）。' }, maxFiles: { type: 'number', description: '每仓库最多扫描源码文件数（默认 120）。' }, includeDetails: { type: 'boolean', description: '不传 plugin 时也返回每个插件的完整变更清单（默认只返回摘要，体积小）。' } }, additionalProperties: false },
    output: { schema: { type: 'object' }, render: (_args, value) => [{ type: 'text', text: JSON.stringify(value, null, 2) }] },
    isConcurrencySafe: () => true,
    async execute(args = {}) {
      try {
        const targetVersion = args?.targetVersion ?? SUPPORTED_TARGET
        if (targetVersion !== SUPPORTED_TARGET) return { ok: false, tool: 'compat_plan_adaptation', error: `unsupported targetVersion: ${targetVersion} (内置 KB 仅 ${SUPPORTED_TARGET})` }
        const kb = loadTargetKB(targetVersion)
        const maxFiles = Number.isFinite(args?.maxFiles) ? Math.max(1, Math.min(300, Number(args.maxFiles))) : 120
        const plan = planAdaptation({ kb, targetVersion, maxFiles })
        const selected = typeof args?.plugin === 'string' && args.plugin.length > 0 ? plan.plans.filter((p) => p.plugin === args.plugin || p.plugin.includes(args.plugin)) : null
        if (typeof args?.plugin === 'string' && args.plugin.length > 0 && selected.length === 0) return { ok: false, tool: 'compat_plan_adaptation', error: `plugin not found in mapping: ${args.plugin}`, known: plan.plans.map((p) => p.plugin) }
        const compact = (p) => ({ plugin: p.plugin, ownedBy: p.ownedBy, autoEligible: p.autoEligible, repoPath: p.repoPath, status: p.status, filesScanned: p.filesScanned, riskSummary: p.riskSummary ?? null, notes: p.notes, proposedChanges: p.proposedChanges.length, manualReview: p.manualReview.length, uncertain: p.uncertain.length })
        const out = { ok: true, tool: 'compat_plan_adaptation', mode: plan.mode, readOnly: true, targetVersion: plan.targetVersion, generatedAt: plan.generatedAt, kb: plan.kb, summary: plan.summary, policy: plan.policy }
        if (selected) { out.plan = selected.map((p) => ({ ...p, guideRefs: [...new Set([...p.proposedChanges, ...p.manualReview].map((x) => x.guideId))] })) }
        else if (args?.includeDetails === true) out.plans = plan.plans
        else out.plans = plan.plans.map(compact)
        out.note = '只读：未写任何插件文件、未安装 0.4、未修改真实仓库；codemod 仅在本工具内存中预演 before/after。真实执行需未来版本升级/用户触发 + 确认 + 备份/分支/回滚策略（见 DESIGN §9）。'
        return out
      } catch (error) { return { ok: false, tool: 'compat_plan_adaptation', error: String(error?.stack ?? error) } }
    },
  }

  /** M4：队列写入统一实现（工具与 POST 路由共用；只写自己的 dataDir）。 */
  async function performQueueAction(args = {}) {
    const env = resolveEnv(cfg.reportDir ? { dataDir: cfg.reportDir } : {})
    const dataDir = dataDirOf(env, cfg)
    // 当前运行时版本（只读 cordisInspect；失败 none）
    let runtimeVersion = null
    try {
      const insp = ctx.get('cordisInspect')
      if (insp && typeof insp.query === 'function') {
        const data = await insp.query('host', 'Runtime', 'getVersion', {}, undefined, AbortSignal.timeout(4000))
        if (typeof data?.version === 'string') runtimeVersion = data.version
      }
    } catch { /* ignore */ }
    const kb = loadBuiltinKB()
    const registrySnapshot = dataDir ? loadRegistrySnapshot(dataDir) : null
    const res = applyQueueAction({ dataDir, kb, registrySnapshot, runtimeVersion, op: args?.op, versions: args?.versions, note: typeof args?.note === 'string' ? args.note.slice(0, 300) : undefined })
    if (!res.ok) return res
    return { ok: true, tool: 'compat_queue_action', plugin: PLUGIN, version: VERSION, readOnly: false, persistedTo: dataDir ? versionPaths(dataDir).queue : null, op: res.op, changed: res.changed, unchanged: res.unchanged, state: res.state, ...res.view, note: '仅写本插件自己的 queue.json/catalog.json；request-adapt 只把版本标为 pending（已加入待适配队列，等待适配引擎执行），不代表已开始/完成真实代码修改；不安装 0.4、不改其他插件。' }
  }

  /**
   * M5：执行 registry 刷新并重建保存 catalog（POST refresh-registry 与激活共用底层 refreshRegistryAndCatalog）。
   * - force=false 时仅当快照缺失/超过 TTL 才联网；force=true 无条件探测（手动「刷新」）。
   * - 探测失败/超时：保留旧快照，仍重建/保存旧视图，返回 refresh.ok=false（HTTP 200，不丢当前队列视图）；写自己的诊断。
   * - 只写自己的 dataDir（versions/registry-snapshot.json、catalog.json 及诊断文件），不写 profile/queue 状态。
   */
  async function performRegistryRefresh({ force = true, fetchImpl = globalThis.fetch } = {}) {
    const env = resolveEnv(cfg.reportDir ? { dataDir: cfg.reportDir } : {})
    const dataDir = dataDirOf(env, cfg)
    if (!dataDir) return { ok: false, action: 'refresh-registry', error: 'dataDir unavailable' }
    let runtimeVersion = null
    try {
      const insp = ctx.get('cordisInspect')
      if (insp && typeof insp.query === 'function') {
        const data = await insp.query('host', 'Runtime', 'getVersion', {}, undefined, AbortSignal.timeout(4000))
        if (typeof data?.version === 'string') runtimeVersion = data.version
      }
    } catch { /* ignore */ }
    const out = await refreshRegistryAndCatalog({
      dataDir,
      kb: loadBuiltinKB(),
      fetchImpl,
      now: Date.now,
      ttlMs: cfg.registryTtlMs,
      timeoutMs: cfg.registryTimeoutMs,
      force: force !== false,
      runtimeVersion,
    })
    const info = out.refreshInfo
    if (info.attempted && !info.ok) {
      writeDiagnostic(env, 'last-registry-refresh-error.txt', `at=${new Date().toISOString()}\nvia=refresh-registry\nforce=${force !== false}\nerror=${String(info.error ?? 'unknown')}\nfallbackSnapshotFetchedAt=${String(info.fetchedAt ?? 'none')}\n`)
    }
    return {
      ok: true,
      action: 'refresh-registry',
      plugin: PLUGIN,
      version: VERSION,
      readOnly: false,
      attempted: info.attempted,
      refreshed: info.refreshed,
      stale: info.stale,
      registryRefresh: { attempted: info.attempted, ok: info.ok, error: info.error, force: force !== false, ttlMs: info.ttlMs, timeoutMs: info.timeoutMs },
      ...compactVersionView(out.view),
      outputs: { dataDir },
    }
  }

  const queueTool = {
    name: 'compat_queue_action',
    description: 'M4 版本待处理队列写入（仅写本插件自己的 dataDir）：op=skip（标记跳过，待处理队列、可恢复）/unskip（skipped/pending→seen，从队列恢复为已看过）/request-adapt（标记 pending+requestedAt，表示已加入待适配队列等待引擎执行，不表示已适配）。versions 为版本字符串数组（必须 > lastAdapted 的候选版本）；整批校验通过才原子写 queue.json 并刷新 catalog.json。不安装 0.4、不改任何插件代码/profile。',
    parameters: { type: 'object', properties: { op: { type: 'string', enum: QUEUE_OPS, description: 'skip | unskip | request-adapt' }, versions: { type: 'array', items: { type: 'string' }, description: '候选版本列表（如 ["0.4.0-rc.1"]）' }, note: { type: 'string', description: '可选备注（最长 300 字）' } }, required: ['op', 'versions'], additionalProperties: false },
    output: { schema: { type: 'object' }, render: (_args, value) => [{ type: 'text', text: JSON.stringify(value, null, 2) }] },
    isConcurrencySafe: () => false,
    async execute(args = {}) {
      try { return await performQueueAction(args) } catch (error) { return { ok: false, tool: 'compat_queue_action', error: String(error?.message ?? error) } }
    },
  }

  ctx.tools.register(statusTool)
  ctx.tools.register(checkTool)
  ctx.tools.register(reportTool)
  ctx.tools.register(versionsTool)
  ctx.tools.register(m2Tool)
  ctx.tools.register(adaptationTool)
  ctx.tools.register(queueTool)

  /* ------------------------------ route ------------------------------ */
  let webServer = null
  try { webServer = ctx.get('webServer') } catch { webServer = null }
  if (webServer && typeof webServer.register === 'function') {
    const send = (res, status, value, contentType = 'application/json; charset=utf-8') => {
      res.writeHead(status, { 'content-type': contentType, 'cache-control': 'no-store' })
      res.end(contentType.startsWith('application/json') ? JSON.stringify(value) : String(value))
    }
    const dispose = webServer.register({
      kind: 'prefix',
      path: '/compat-doctor/api',
      handler: async (req, res) => {
        try {
          if (req.method === 'POST') {
            // M4/M5：写入口 —— 同源 JSON POST + 自定义头 + Origin/Sec-Fetch-Site 校验 + body ≤16KB；
            // action 仅 queue（队列状态）或 refresh-registry（重查 registry、更新自己的快照/catalog）。
            const expectedOrigin = (() => { try { return webServer.getOrigin?.() ?? `http://${req.headers?.host ?? '127.0.0.1'}` } catch { return `http://${req.headers?.host ?? '127.0.0.1'}` } })()
            const gate = checkWriteRequest(req, expectedOrigin, WRITE_ACTIONS)
            if (!gate.ok) { send(res, gate.status ?? 403, { ok: false, error: gate.reason }); return }
            let body
            try { body = await readJsonBody(req, 16 * 1024) } catch (error) { send(res, error?.status ?? 400, { ok: false, error: String(error?.message ?? error) }); return }
            // 守卫允许的 header 值集合与 body.action 必须一致：防止拿 queue 头复用到其它 action。
            if (typeof body?.action !== 'string' || !WRITE_ACTIONS.includes(body.action) || req.headers?.[WRITE_HEADER] !== body.action) {
              send(res, 403, { ok: false, error: `${WRITE_HEADER} header must match body.action (queue | refresh-registry)` }); return
            }
            if (body.action === 'queue') {
              const result = await performQueueAction({ op: body?.op, versions: body?.versions, note: body?.note })
              if (!result.ok) { send(res, 400, result); return }
              send(res, 200, result); return
            }
            if (body?.action === 'refresh-registry') {
              // force 缺省 true；打开队列时的自动刷新显式传 force:false（服务端再做 TTL 节流）。
              const result = await performRegistryRefresh({ force: body?.force !== false })
              if (!result.ok) { send(res, 500, result); return }
              send(res, 200, result); return
            }
            send(res, 400, { ok: false, error: 'unsupported action; accepted actions: "queue", "refresh-registry"' }); return
          }
          if (req.method !== 'GET' && req.method !== 'HEAD') { send(res, 405, { ok: false, error: 'method not allowed; use GET for read-only queries or same-origin JSON POST action:"queue"|"refresh-registry"' }); return }
          const url = new URL(req.url ?? '/', 'http://localhost')
          const mode = url.searchParams.get('mode') ?? 'health'
          if (mode === 'health') { send(res, 200, { ok: true, plugin: PLUGIN, version: VERSION, readOnly: true, modes: ['health', 'status', 'check', 'report', 'history', 'versions'] }); return }
          const env = resolveEnv(cfg.reportDir ? { dataDir: cfg.reportDir } : {})
          const dataDir = dataDirOf(env, cfg)
          if (mode === 'versions') {
            // M4/M5：纯读（persist:false）：不联网、不写 registry-snapshot/queue/catalog；
            // 仅按现有快照/队列在内存计算紧凑视图与 prompt。真正刷新走 POST {action:'refresh-registry'}。
            const ctxOut = await versionViewFor({}, { persist: false })
            send(res, 200, { ok: true, plugin: PLUGIN, version: VERSION, readOnly: true, ...compactVersionView(ctxOut.view), outputs: { dataDir: ctxOut.dataDir } })
            return
          }
          if (mode === 'status') {
            const report = readLatestReport(dataDir)
            if (!report) { send(res, 404, { ok: false, hasReport: false, error: '还没有报告；调用 mode=check' }); return }
            send(res, 200, { ok: true, hasReport: true, ...compactSummary(report) }); return
          }
          if (mode === 'report') {
            const report = readLatestReport(dataDir)
            if (!report) { send(res, 404, { ok: false, error: '还没有报告；调用 mode=check' }); return }
            if (url.searchParams.get('format') === 'markdown') { send(res, 200, readLatestMarkdown(dataDir) ?? renderMarkdown(report), 'text/markdown; charset=utf-8'); return }
            send(res, 200, { ok: true, report }); return
          }
          if (mode === 'history') { send(res, 200, { ok: true, items: readHistory(dataDir).slice(0, Math.max(1, Math.min(100, Number(url.searchParams.get('limit')) || 10))) }); return }
          if (mode === 'check') {
            const { report, outputs } = await exclusive(() => doCheck({ online: url.searchParams.get('online') === '1', trigger: 'route:compat_check' }))
            if (url.searchParams.get('format') === 'full') { send(res, 200, { ok: true, report, outputs }); return }
            send(res, 200, { ok: true, ...compactSummary(report), checks: report.checks.map((c) => ({ id: c.id, status: c.status, summary: c.summary })), outputs }); return
          }
          send(res, 400, { ok: false, error: `unknown mode "${mode}"; use health|status|check|report|history` })
        } catch (error) {
          try { send(res, 500, { ok: false, error: String(error?.message ?? error) }) } catch { /* response gone */ }
        }
      },
    })
    ctx.effect?.(() => dispose)
  }

  /* ---------------------- 可选：激活后自动 live 体检 ---------------------- */
  if (cfg.runOnActivate) {
    const timer = setTimeout(() => {
      // M1/M5：激活时初始化自己的版本队列/目录。
      // 先检查 registry 快照：缺失或超过 TTL（默认 6h）才 await 一次有界 probeHostRegistry（默认 9s）；
      // 成功落盘新快照，再用新快照重建保存 catalog/prompt（新版本自动进入 unseen 候选）；
      // 失败/超时保留旧快照并继续用旧快照建视图，只写自己的诊断，不抛到启动、不影响其它能力。
      const env0 = (() => { try { return resolveEnv(cfg.reportDir ? { dataDir: cfg.reportDir } : {}) } catch { return null } })()
      const dir0 = (() => { try { return env0 ? dataDirOf(env0, cfg) : null } catch { return null } })()
      if (dir0) {
        initializeVersionStoreOnActivate({
          dataDir: dir0,
          kb: loadBuiltinKB(),
          fetchImpl: globalThis.fetch,
          now: Date.now,
          ttlMs: cfg.registryTtlMs,
          timeoutMs: cfg.registryTimeoutMs,
          force: false,
        }).then((out) => {
          const info = out?.refreshInfo
          if (info?.attempted && !info.ok) {
            writeDiagnostic(env0, 'last-registry-refresh-error.txt', `at=${new Date().toISOString()}\nvia=live:on-activate\nstale=${String(info.stale)}\nttlMs=${String(info.ttlMs)}\ntimeoutMs=${String(info.timeoutMs)}\nerror=${String(info.error ?? 'unknown')}\nfallbackSnapshotFetchedAt=${String(info.fetchedAt ?? 'none')}\n`)
          }
        }).catch((error) => {
          try { console.error('[compat-doctor] version store init failed:', String(error?.message ?? error)) } catch { /* ignore */ }
          if (env0) writeDiagnostic(env0, 'last-version-init-error.txt', `at=${new Date().toISOString()}\nmessage=${String(error?.message ?? error)}\nstack:\n${String(error?.stack ?? error)}\n`)
        })
      }
      exclusive(() => doCheck({ online: cfg.online === true, trigger: 'live:on-activate' }))
        .catch((error) => {
          // 只记录到进程日志与自己的数据目录，不写 profile。自动体检失败不影响工具/路由能力（用户仍可手动 compat_check）。
          try { console.error('[compat-doctor] on-activate live check failed:', String(error?.message ?? error)) } catch { /* ignore */ }
          const env = resolveEnv(cfg.reportDir ? { dataDir: cfg.reportDir } : {})
          writeDiagnostic(env, 'last-activate-error.txt', `at=${new Date().toISOString()}\nmessage=${String(error?.message ?? error)}\nstack:\n${String(error?.stack ?? error)}\n`)
        })
    }, 2500)
    if (typeof ctx.effect === 'function') {
      ctx.effect(() => () => clearTimeout(timer))
    } else if (typeof timer.unref === 'function') {
      timer.unref()
    }
  }
}

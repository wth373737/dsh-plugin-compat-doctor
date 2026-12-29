/**
 * 采集层（文件系统部分）：从 profile 目录 / 运行时安装目录只读收集检查所需输入。
 * 不写任何文件、不发起网络请求、不读取凭据文件。
 */
import fs from 'node:fs'
import path from 'node:path'
import { sourceKind } from './checks/declarations.js'
import { readPatch, readYamlValue } from './yaml-doc.js'
import { BUILTIN_ROUTES, discoverLiteralRoutes } from './checks/routes.js'
import { parseResourceGuardHeavy } from './checks/tools.js'
import { packageBaseName } from './similarity.js'

/**
 * 运行时安装目录探测：优先环境变量 DSH_INSTALL_DIR；否则从 argv[1] 向上找名为 @deepseek-ai/dsh 的
 * package.json（CLI 形态，如隔离探针），再退回桌面安装目录布局。
 * 为什么需要：隔离 CLI 探针若不继承 DSH_INSTALL_DIR，运行时的 @deepseek-ai 包与官方 shipped preset
 * 就会找不到，bundleDeps / presetDrift 会误报。
 */
export function detectInstallDir() {
  const pe = process.env
  if (pe.DSH_INSTALL_DIR) return pe.DSH_INSTALL_DIR
  try {
    let dir = path.dirname(fs.realpathSync(process.argv[1] || ''))
    for (let i = 0; i < 14; i++) {
      const pj = path.join(dir, 'package.json')
      if (fs.existsSync(pj)) {
        try {
          const j = JSON.parse(fs.readFileSync(pj, 'utf8'))
          if (j.name === '@deepseek-ai/dsh') return dir
        } catch { /* ignore */ }
      }
      const parent = path.dirname(dir)
      if (parent === dir) break
      dir = parent
    }
  } catch { /* ignore */ }
  const exeDir = path.dirname(process.execPath || '')
  for (const rel of [
    ['resources', 'app.asar', 'dsh', 'node_modules', '@deepseek-ai', 'dsh'],
    ['resources', 'app', 'node_modules', '@deepseek-ai', 'dsh'],
  ]) {
    const cand = path.join(exeDir, ...rel)
    if (fs.existsSync(path.join(cand, 'package.json'))) return cand
  }
  return null
}

export function resolveEnv(overrides = {}) {
  const pe = process.env
  const dshHome = overrides.dshHome ?? pe.DSH_HOME ?? null
  let profileDir = overrides.profileDir ?? pe.DSH_PROFILE_DIR ?? null
  let profileName = overrides.profileName ?? pe.DSH_PROFILE ?? null
  if (!profileDir && dshHome && profileName) profileDir = path.join(dshHome, 'profiles', profileName)
  if (!profileName && profileDir) profileName = path.basename(profileDir)
  const installDir = overrides.installDir ?? detectInstallDir()
  const dataDir = overrides.dataDir ?? (dshHome ? path.join(dshHome, 'dsh-plugin-compat-doctor') : null)
  const webUrl = overrides.webUrl ?? pe.DSH_WEB_URL ?? null
  return {
    dshHome, profileDir, profileName, installDir, dataDir, webUrl,
    nodeVersion: process.versions.node, platform: process.platform, pid: process.pid, cwd: process.cwd(), execPath: process.execPath,
  }
}

function readTextSafe(file, errors) {
  try { return fs.readFileSync(file, 'utf8') } catch (error) { errors.push(`读取失败 ${file}: ${error?.code ?? error?.message ?? error}`); return null }
}
function readJsonSafe(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')) } catch { return null }
}
function exists(p) { try { fs.accessSync(p); return true } catch { return false } }
function isDir(p) { try { return fs.statSync(p).isDirectory() } catch { return false } }

/** 枚举 node_modules 顶层的包名（含 @scope 下的子包）。 */
export function listTopLevelPackageNames(nodeModulesDir) {
  const names = []
  let entries
  try { entries = fs.readdirSync(nodeModulesDir, { withFileTypes: true }) } catch { return names }
  for (const e of entries) {
    if (!e.isDirectory() && !e.isSymbolicLink()) continue
    if (e.name === '.bin' || e.name === '.pnpm' || e.name === '.ignored' || e.name === '.cache') continue
    if (e.name.startsWith('@')) {
      let children
      try { children = fs.readdirSync(path.join(nodeModulesDir, e.name), { withFileTypes: true }) } catch { continue }
      for (const c of children) {
        if (c.isDirectory() || c.isSymbolicLink()) names.push(`${e.name}/${c.name}`)
      }
    } else {
      names.push(e.name)
    }
  }
  return names
}

/** 递归找 profile 里的 @deepseek-ai/dsh* 副本（兼容旧布局：嵌套 node_modules）。 */
export function findProfileCopies(nodeModulesDir, { maxVisited = 40000 } = {}) {
  const copies = []
  const seen = new Set()
  let visited = 0
  const isLinked = (p) => { try { return fs.lstatSync(p).isSymbolicLink() } catch { return false } }
  function walk(dir) {
    if (visited > maxVisited) return
    let entries
    try { entries = fs.readdirSync(dir, { withFileTypes: true }) } catch { return }
    for (const e of entries) {
      visited++
      if (visited > maxVisited) return
      if (e.name === '.git') continue
      const full = path.join(dir, e.name)
      if (!(e.isDirectory())) continue
      if (e.name === '@deepseek-ai') {
        let children = []
        try { children = fs.readdirSync(full, { withFileTypes: true }) } catch { continue }
        for (const c of children) {
          if (!c.isDirectory()) continue
          if (!c.name.startsWith('dsh')) continue
          const pj = path.join(full, c.name, 'package.json')
          const json = readJsonSafe(pj)
          if (json && typeof json.version === 'string') {
            const real = `${json.name ?? '@deepseek-ai/' + c.name}@${json.version}`
            if (!seen.has(real + '|' + full)) {
              seen.add(real + '|' + full)
              copies.push({ name: json.name ?? '@deepseek-ai/' + c.name, version: json.version, path: full })
            }
          }
        }
        continue // 不深入 @deepseek-ai 内部
      }
      if (e.name === 'node_modules') { walk(full); continue }
      // 其他包目录里的嵌套 node_modules 也算
      if (isLinked(full)) continue
      const nested = path.join(full, 'node_modules')
      if (exists(nested)) walk(nested)
      else if (dir.endsWith('node_modules')) {
        // 包的内部目录（如 dsh-foo/lib 或 dsh-foo/node_modules 已处理）——只深一层找 node_modules
        const e2 = (() => { try { return fs.readdirSync(full, { withFileTypes: true }) } catch { return [] } })()
        for (const x of e2) {
          if (x.isDirectory() && x.name === 'node_modules') walk(path.join(full, x.name))
        }
      }
    }
  }
  if (exists(nodeModulesDir)) walk(nodeModulesDir)
  return copies
}

function stripRow(row) {
  return { id: row.id ?? null, name: row.name ?? null, line: row.line ?? null, depth: row.depth ?? 0, parent: row.parent ?? null, disabled: row.disabled ?? null, disabledExpr: row.disabledExpr ?? null }
}

export function collectRuntimePresets(installDir, errors = []) {
  const out = []
  if (!installDir) return out
  const scopeDir = path.dirname(installDir)
  let presetsDir = path.join(scopeDir, 'dsh-web-app', 'presets')
  if (!isDir(presetsDir)) {
    // 兜底：在同 scope 里找 dsh-web-app
    try {
      for (const n of fs.readdirSync(scopeDir)) {
        const cand = path.join(scopeDir, n, 'presets')
        if (n.includes('web-app') && isDir(cand)) { presetsDir = cand; break }
      }
    } catch { /* ignore */ }
  }
  if (!isDir(presetsDir)) { errors.push(`官方 shipped preset 目录不存在：${presetsDir}`); return out }
  let files = []
  try { files = fs.readdirSync(presetsDir).filter((f) => /\.ya?ml$/u.test(f)) } catch (error) { errors.push(`读取 preset 目录失败: ${error?.message ?? error}`); return out }
  for (const file of files) {
    const text = readTextSafe(path.join(presetsDir, file), errors)
    if (text === null) continue
    const parsed = readPatch(text)
    if (!parsed.ok) { errors.push(`官方 preset ${file} 解析失败: ${parsed.error}`); continue }
    for (const p of parsed.presets) {
      out.push({ file, patchRowId: p.patchRowId, presetId: p.presetId, order: p.order, topLevelIds: p.topLevelIds, allIds: p.allIds, rows: p.rows.map(stripRow) })
    }
  }
  return out
}

/** 读取自有 link 插件的源码与文档（给 B5 文档口径 / B7 readiness 用）。 */
function collectOwnPluginTexts(installed, errors) {
  const docs = []
  const sources = []
  // 不扫描本插件自己：readiness 的正则字面量会自我命中，纯属噪声。
  const own = installed.filter((p) => (p.sourceKind === 'link' || p.sourceKind === 'file') && p.path && p.name !== '@local/dsh-plugin-compat-doctor')
  for (const pkg of own) {
    const dir = pkg.path
    for (const rel of ['README.md', 'README.zh.md', 'README.zh-CN.md', 'docs/DETAIL.md']) {
      const full = path.join(dir, rel)
      if (!exists(full)) continue
      const text = readTextSafe(full, [])
      if (text !== null) docs.push({ plugin: pkg.name, file: rel, text })
    }
    // 源码文件：index.js / client.js / lib 下浅层 js
    const candidates = ['index.js', 'client.js']
    const libDir = path.join(dir, 'lib')
    if (isDir(libDir)) {
      try {
        for (const f of fs.readdirSync(libDir, { withFileTypes: true })) {
          if (f.isFile() && /\.(?:js|mjs|cjs)$/u.test(f.name)) candidates.push(`lib/${f.name}`)
        }
      } catch { /* ignore */ }
    }
    for (const rel of candidates) {
      const full = path.join(dir, rel)
      let st
      try { st = fs.statSync(full) } catch { continue }
      if (!st.isFile() || st.size > 1_500_000) continue
      const text = readTextSafe(full, [])
      if (text !== null) sources.push({ plugin: pkg.name, file: rel, text })
      if (rel === 'index.js') pkg._indexText = text
    }
  }
  return { docs, sources }
}

function inspectStorage(storagesDir) {
  const domains = []
  if (!storagesDir || !isDir(storagesDir)) return domains
  let entries
  try { entries = fs.readdirSync(storagesDir, { withFileTypes: true }) } catch { return domains }
  for (const e of entries) {
    const full = path.join(storagesDir, e.name)
    const item = { name: e.name, kind: e.isDirectory() ? 'dir' : 'file' }
    if (e.isDirectory()) {
      try { item.bytes = undefined; item.children = fs.readdirSync(full).length; item.note = `子项 ${item.children} 个` } catch { /* ignore */ }
    } else {
      try { item.bytes = fs.statSync(full).size } catch { /* ignore */ }
      if (/\.json$/u.test(e.name) && (item.bytes ?? 0) < 3_000_000) {
        const json = readJsonSafe(full)
        if (json && typeof json === 'object' && !Array.isArray(json)) {
          const keys = Object.keys(json)
          const markers = {}
          for (const k of ['version', 'schemaVersion', 'formatVersion', 'v']) if (Object.prototype.hasOwnProperty.call(json, k)) markers[k] = json[k]
          if (json.unit && typeof json.unit === 'object') for (const k of ['version', 'schemaVersion', 'v']) if (json.unit[k] !== undefined) markers[`unit.${k}`] = json.unit[k]
          let note = `JSON 顶层键 [${keys.slice(0, 8).join(', ')}]`
          if (Object.keys(markers).length) note += `；version 标记 ${JSON.stringify(markers)}`
          if (e.name === 'workspace.json' && json.tables && typeof json.tables === 'object') note += `；tables [${Object.keys(json.tables).slice(0, 6).join(', ')}]`
          item.note = note
          if (Object.keys(markers).length) item.versionMarkers = markers
        } else if (json !== null) item.note = `JSON ${Array.isArray(json) ? 'array' : typeof json}`
        else item.note = '不是合法 JSON（或为空）→ 未作结构判定'
      }
    }
    domains.push(item)
  }
  return domains
}

export function collectEnvironment({ env, options = {} }) {
  const errors = []
  const files = { readErrors: errors, installed: [], installedMissing: [], profileCopies: [], runtimePresets: [], docs: [], sources: [], smokeManifests: [], profileConfigTexts: [] }
  const profileDir = env.profileDir
  if (!profileDir) errors.push('缺少 profileDir（DSH_PROFILE_DIR / DSH_HOME+DSH_PROFILE）')

  const manifestPath = profileDir ? path.join(profileDir, 'package.json') : null
  files.manifestText = manifestPath ? readTextSafe(manifestPath, errors) : null
  try { files.manifest = files.manifestText ? JSON.parse(files.manifestText) : null } catch (error) { errors.push(`profile package.json 解析失败: ${error?.message ?? error}`); files.manifest = null }
  files.manifestPath = manifestPath

  if (profileDir) {
    const patchPath = path.join(profileDir, 'cordis.patch.yml')
    files.patchPath = patchPath
    files.patchText = readTextSafe(patchPath, errors)
    files.patchParsed = files.patchText !== null ? readPatch(files.patchText) : { ok: false, error: 'cordis.patch.yml 不存在', overrides: [], insertions: [], presets: [] }
    if (files.patchParsed.ok !== true && files.patchParsed.error && files.patchText !== null) errors.push(`cordis.patch.yml 解析失败: ${files.patchParsed.error}`)

    const wsPath = path.join(profileDir, 'pnpm-workspace.yaml')
    files.workspacePath = wsPath
    files.workspaceText = readTextSafe(wsPath, errors)
    const ws = files.workspaceText !== null ? readYamlValue(files.workspaceText) : { ok: false, error: 'pnpm-workspace.yaml 不存在' }
    if (!ws.ok) errors.push(`pnpm-workspace.yaml 解析失败: ${ws.error}`)
    files.workspace = ws.ok ? ws.value : null

    const lockPath = path.join(profileDir, 'pnpm-lock.yaml')
    files.lockPath = lockPath
    files.lockText = readTextSafe(lockPath, errors)
    const lk = files.lockText !== null ? readYamlValue(files.lockText) : { ok: false, error: 'pnpm-lock.yaml 不存在' }
    if (!lk.ok) errors.push(`pnpm-lock.yaml 解析失败: ${lk.error}`)
    files.lock = lk.ok ? lk.value : null

    const compat = readJsonSafe(path.join(profileDir, 'compatibility.json'))
    files.compatibility = compat ?? { exemptions: {}, warnings: [] }
  }

  const manifest = files.manifest
  const deps = manifest?.dependencies && typeof manifest.dependencies === 'object' ? manifest.dependencies : {}
  const bundles = Array.isArray(manifest?.dsh?.profile?.bundles) ? manifest.dsh.profile.bundles : []
  const nodeModulesDir = profileDir ? path.join(profileDir, 'node_modules') : null
  files.profilePackageNames = nodeModulesDir ? listTopLevelPackageNames(nodeModulesDir) : []
  files.profileDirName = profileDir
  files.nodeModulesDir = nodeModulesDir

  const scopeDir = env.installDir ? path.dirname(env.installDir) : null
  let runtimePkgBases = []
  if (scopeDir && isDir(scopeDir)) {
    try { runtimePkgBases = fs.readdirSync(scopeDir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name) } catch (error) { errors.push(`读取运行时包目录失败: ${error?.message ?? error}`) }
  } else if (env.installDir) {
    errors.push(`运行时包目录不存在: ${scopeDir}`)
  }
  files.runtimePackageBases = runtimePkgBases
  files.runtimePackageNames = runtimePkgBases.map((n) => (n.startsWith('@') ? n : `@deepseek-ai/${n}`))

  // ---- installed bundles ----
  const order = [...new Set([...bundles, ...Object.keys(deps)])]
  for (const name of order) {
    const spec = Object.prototype.hasOwnProperty.call(deps, name) ? deps[name] : null
    let dir = null
    let manifestJson = null
    const inProfile = nodeModulesDir ? path.join(nodeModulesDir, name) : null
    if (inProfile) {
      const pj = path.join(inProfile, 'package.json')
      if (exists(pj)) { manifestJson = readJsonSafe(pj); dir = inProfile }
    }
    let source = spec === null ? 'install-provided' : sourceKind(spec)
    if (manifestJson === null && name.startsWith('@deepseek-ai/') && scopeDir) {
      const base = name.split('/')[1]
      const pj = path.join(scopeDir, base, 'package.json')
      if (exists(pj)) { manifestJson = readJsonSafe(pj); dir = path.join(scopeDir, base); source = 'install-provided' }
    }
    if (manifestJson === null) {
      if (spec !== null) files.installedMissing.push(name)
      else errors.push(`bundle ${name} 既未安装也不是运行时自带包`)
      continue
    }
    let real = dir
    try { real = fs.realpathSync.native(dir) } catch { /* keep */ }
    files.installed.push({ name, spec, sourceKind: source, path: real, manifest: manifestJson, verifiedEvidence: null })
  }

  // ---- installedAll（@linxin666 家族 + deps）----
  files.installedAll = {}
  const wantVersions = new Set([...files.installed.map((p) => p.name), ...files.profilePackageNames.filter((n) => n.startsWith('@linxin666/'))])
  for (const name of wantVersions) {
    if (name.startsWith('@deepseek-ai/')) continue
    const p = files.installed.find((x) => x.name === name)
    if (p?.manifest?.version) { files.installedAll[name] = { version: p.manifest.version }; continue }
    const pj = nodeModulesDir ? path.join(nodeModulesDir, name, 'package.json') : null
    if (pj) { const j = readJsonSafe(pj); if (j?.version) files.installedAll[name] = { version: j.version } }
  }

  // ---- profile copies / runtime presets ----
  if (nodeModulesDir) files.profileCopies = findProfileCopies(nodeModulesDir)
  files.runtimePresets = collectRuntimePresets(env.installDir, errors)

  // ---- own plugin docs / sources ----
  const texts = collectOwnPluginTexts(files.installed, errors)
  files.docs = texts.docs
  files.sources = texts.sources

  // ---- smoke manifests（compat/smoke.json 约定）----
  for (const pkg of files.installed) {
    const smokePath = pkg.path ? path.join(pkg.path, 'compat', 'smoke.json') : null
    if (!smokePath || !exists(smokePath)) continue
    const smoke = readJsonSafe(smokePath)
    if (smoke === null) { errors.push(`${pkg.name}: compat/smoke.json 不是合法 JSON`); continue }
    files.smokeManifests.push({ plugin: pkg.name, path: smokePath, smoke })
    if (smoke.verifiedAt || smoke.verified) pkg.verifiedEvidence = smoke.verified ?? { verifiedAt: smoke.verifiedAt }
  }

  // ---- resource-guard heavy 列表 ----
  const rg = files.installed.find((p) => p.name === 'dsh-plugin-resource-guard' || /dsh-resource-guard/u.test(p.path ?? ''))
  if (rg && rg.path) {
    const est = path.join(rg.path, 'lib', 'estimate.js')
    if (exists(est)) {
      const src = readTextSafe(est, [])
      const parsed = parseResourceGuardHeavy(src ?? '')
      files.resourceGuard = { present: true, sourcePath: est, parsed, error: parsed === null ? '无法解析 SHELL_TOOLS / FANOUT_TOOLS / isHeavyTool' : null }
    } else {
      files.resourceGuard = { present: true, sourcePath: est, parsed: null, error: 'lib/estimate.js 不存在' }
    }
  } else {
    files.resourceGuard = { present: false }
  }

  // ---- storage domains ----
  files.storageDomains = env.dshHome ? inspectStorage(path.join(env.dshHome, 'storages')) : []
  files.storagesDir = env.dshHome ? path.join(env.dshHome, 'storages') : null

  // ---- AGENTS.md ----
  files.agentsMdText = env.dshHome ? (readTextSafe(path.join(env.dshHome, 'AGENTS.md'), []) ?? null) : null

  // ---- upgrade guide（0.4 前瞻资料；只读可读性）----
  const guideCandidates = [
    process.env.COMPAT_DOCTOR_GUIDE,
    ...(options.guidePaths ?? []),
    'I:/agent统筹规划/020/_research/dsh-0.4.0-rc.1/package/docs/upgrade-guide/README.md',
    'I:/agent统筹规划/020/_research/dsh-0.4.0-rc.1/package/docs/upgrade-guide/README.zh.md',
  ].filter((x) => typeof x === 'string' && x.length > 0)
  files.upgradeGuide = null
  for (const g of guideCandidates) {
    if (!exists(g)) continue
    let text = ''
    try { text = fs.readFileSync(g, 'utf8').slice(0, 400_000) } catch { continue }
    files.upgradeGuide = { path: g, text }
    break
  }

  // ---- profile 配置文本（readiness 扫描用）----
  if (files.patchText) files.profileConfigTexts.push({ label: 'cordis.patch.yml', text: files.patchText })
  if (files.workspaceText) files.profileConfigTexts.push({ label: 'pnpm-workspace.yaml', text: files.workspaceText })

  // ---- route catalog ----
  files.routeCatalog = buildRouteCatalog({ files, manifest, deps, includeSelf: options.includeSelfRoute === true })

  files.declarationPreview = undefined
  return files
}

export function buildRouteCatalog({ files, manifest, deps, includeSelf = false }) {
  const installedNames = new Set([...Object.keys(deps ?? {}), ...(files.installed ?? []).map((p) => p.name)])
  const routes = []
  const seen = new Set()
  const add = (r) => { if (!r.path || seen.has(r.path)) return; seen.add(r.path); routes.push(r) }
  for (const r of BUILTIN_ROUTES) {
    if (r.self) { if (includeSelf) add(r); continue }
    if (installedNames.has(r.plugin)) add(r)
  }
  for (const m of files.smokeManifests ?? []) {
    for (const rr of m.smoke?.routes ?? []) {
      if (typeof rr === 'string') add({ path: rr, plugin: m.plugin, evidence: 'compat/smoke.json' })
      else if (rr && typeof rr.path === 'string') add({ path: rr.path, plugin: m.plugin, evidence: 'compat/smoke.json', method: rr.method ?? null })
    }
  }
  for (const pkg of files.installed ?? []) {
    if (!pkg._indexText) continue
    if (pkg.sourceKind !== 'link' && pkg.sourceKind !== 'file') continue
    for (const p of discoverLiteralRoutes(pkg._indexText)) add({ path: p, plugin: pkg.name, evidence: `${pkg.name}/index.js 中 webServer.register 的字面量 path` })
  }
  return routes
}

/** 清理采集内部字段（避免把大文本/内部对象写进报告输入）。 */
export function publicFilesSummary(files) {
  return {
    manifestPath: files.manifestPath ?? null,
    patchPath: files.patchPath ?? null,
    workspacePath: files.workspacePath ?? null,
    lockPath: files.lockPath ?? null,
    runtimePresets: (files.runtimePresets ?? []).map((p) => ({ file: p.file, patchRowId: p.patchRowId, topLevelCount: p.topLevelIds?.length ?? 0 })),
    docsScanned: (files.docs ?? []).length,
    sourcesScanned: (files.sources ?? []).length,
    smokeManifests: (files.smokeManifests ?? []).map((m) => ({ plugin: m.plugin, tools: m.smoke?.tools?.length ?? 0, routes: m.smoke?.routes?.length ?? 0 })),
  }
}

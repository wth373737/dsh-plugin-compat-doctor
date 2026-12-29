/**
 * YAML 适配层：复用 DSH 运行时自带的纯 JS `yaml` 包（不新增依赖、不下载）。
 *
 * 为什么不用手写解析器：cordis.patch.yml 里有折叠标量、锚点/别名、`!!js` 标签，
 * 官方 shipped preset 也是 YAML。运行时本来就有 `yaml`（dsh-config-editor 在用），
 * 从它所在的位置解析最忠实，还能拿到每个节点的精确行号。
 *
 * 找不到 `yaml` 时 loadYaml() 返回 null，调用方把依赖 YAML 的检查标为 unknown/skip，
 * 不假装通过。
 */
import { createRequire } from 'node:module'
import fs from 'node:fs'
import path from 'node:path'

let cachedYaml

function tryRequireYaml(base) {
  if (!base) return null
  try {
    const req = createRequire(base)
    const lib = req('yaml')
    if (lib && typeof lib.parseDocument === 'function') return lib
  } catch { /* keep looking */ }
  return null
}

function candidateBases() {
  const bases = []
  const env = process.env
  if (env.COMPAT_DOCTOR_YAML_PATH) {
    // 可指向 yaml 包目录，或其 package.json
    const p = env.COMPAT_DOCTOR_YAML_PATH
    try {
      if (fs.statSync(p).isDirectory()) bases.push(path.join(p, 'package.json'))
      else bases.push(p)
    } catch { bases.push(path.join(p, 'package.json')) }
  }
  if (env.DSH_INSTALL_DIR) bases.push(path.join(env.DSH_INSTALL_DIR, 'package.json'))
  // desktop: <exe dir>/resources/app.asar/dsh/node_modules/@deepseek-ai/dsh/package.json
  const exeDir = path.dirname(process.execPath || '')
  bases.push(path.join(exeDir, 'resources', 'app.asar', 'dsh', 'node_modules', '@deepseek-ai', 'dsh', 'package.json'))
  bases.push(path.join(exeDir, 'resources', 'app', 'node_modules', '@deepseek-ai', 'dsh', 'package.json'))
  // CLI: process.argv[1] = .../@deepseek-ai/dsh/lib/bin.js
  try {
    let dir = path.dirname(fs.realpathSync(process.argv[1] || ''))
    for (let i = 0; i < 10; i++) {
      const pj = path.join(dir, 'package.json')
      if (fs.existsSync(pj)) {
        try {
          const j = JSON.parse(fs.readFileSync(pj, 'utf8'))
          if (typeof j.name === 'string' && j.name.startsWith('@deepseek-ai/dsh')) {
            bases.push(pj)
            break
          }
        } catch { /* ignore */ }
      }
      const parent = path.dirname(dir)
      if (parent === dir) break
      dir = parent
    }
  } catch { /* ignore */ }
  // plain require from this file / cwd
  bases.push(import.meta.url, path.join(process.cwd(), 'package.json'))
  return bases
}

export function loadYaml() {
  if (cachedYaml !== undefined) return cachedYaml
  const bases = candidateBases()
  for (const base of bases) {
    let resolved
    try { resolved = base.startsWith('file:') ? base : base } catch { resolved = base }
    const lib = tryRequireYaml(resolved)
    if (lib) {
      cachedYaml = { lib, from: base }
      return cachedYaml
    }
  }
  cachedYaml = null
  return null
}

/** 测试注入用：重置缓存。 */
export function resetYamlCache() {
  cachedYaml = undefined
}

/**
 * 解析 YAML 文本，返回 { ok, doc, lc, lib, errors, warnings, text }。
 * errors 非空时 ok=false。`!!js` 是运行时标签，yaml 会给出 "Unresolved tag" 警告——
 * 这些只记录为 warnings，不当作解析失败。
 */
export function parseYamlDoc(text) {
  const loaded = loadYaml()
  if (loaded === null) {
    return { ok: false, error: 'yaml-unavailable', errors: ['runtime `yaml` package not found'], warnings: [], doc: null, lc: null, lib: null, text }
  }
  const { lib } = loaded
  try {
    const lc = new lib.LineCounter()
    const doc = lib.parseDocument(text, { lineCounter: lc, uniqueKeys: false, strict: false, logLevel: 'silent', prettyErrors: false })
    const errors = doc.errors.map((e) => String(e.message ?? e).split('\n')[0])
    const warnings = doc.warnings.map((e) => String(e.message ?? e).split('\n')[0])
    return { ok: errors.length === 0, doc, lc, lib, errors, warnings, text, from: loaded.from }
  } catch (error) {
    return { ok: false, errors: [String(error?.message ?? error)], warnings: [], doc: null, lc: null, lib, text }
  }
}

/* ------------------------------ AST helpers ------------------------------ */

export function isMap(node) {
  return node !== null && node !== undefined && typeof node === 'object' && Array.isArray(node.items) && node.constructor?.name === 'YAMLMap'
}

export function isSeq(node) {
  return node !== null && node !== undefined && typeof node === 'object' && Array.isArray(node.items) && node.constructor?.name === 'YAMLSeq'
}

export function isScalar(node) {
  return node !== null && node !== undefined && typeof node === 'object' && node.constructor?.name === 'Scalar'
}

/** map 节点取值（返回节点本身）。 */
export function mapGet(mapNode, key) {
  if (!isMap(mapNode)) return undefined
  for (const pair of mapNode.items) {
    const k = pair.key
    const name = k === null || k === undefined ? undefined : (typeof k === 'object' && 'value' in k ? k.value : k)
    if (name === key) return pair.value
  }
  return undefined
}

export function mapHas(mapNode, key) {
  return mapGet(mapNode, key) !== undefined
}

/** Scalar → 原始 JS 值；`!!js` 标签的值包装为 { $js: '<表达式文本>' }。 */
export function scalarValue(node) {
  if (node === undefined || node === null) return undefined
  if (!isScalar(node)) return undefined
  if (typeof node.tag === 'string' && node.tag.endsWith(':js')) return { $js: String(node.value) }
  return node.value
}

export function nodeLine(lc, node) {
  if (!lc || !node || !Array.isArray(node.range)) return null
  try { return lc.linePos(node.range[0]).line } catch { return null }
}

/** 取节点的行区间 [startLine, endLine]。 */
export function nodeLines(lc, node) {
  if (!lc || !node || !Array.isArray(node.range)) return null
  try {
    return [lc.linePos(node.range[0]).line, lc.linePos(node.range[1]).line]
  } catch { return null }
}

/**
 * 把一个 Loader patch 行节点读成结构化数据。
 * row: { id, name, line, disabled, disabledExpr, hasConfig, configNode, nested? }
 */
export function readRowNode(lc, node) {
  if (!isMap(node)) return null
  const idNode = mapGet(node, 'id')
  const nameNode = mapGet(node, 'name')
  const id = scalarValue(idNode)
  const name = scalarValue(nameNode)
  const disabledNode = mapGet(node, 'disabled')
  const disabledRaw = disabledNode === undefined ? undefined : scalarValue(disabledNode)
  return {
    id: typeof id === 'string' ? id : null,
    name: typeof name === 'string' ? name : null,
    line: nodeLine(lc, node),
    lineEnd: nodeLines(lc, node)?.[1] ?? null,
    disabled: disabledRaw === undefined ? undefined : (disabledRaw !== null && typeof disabledRaw === 'object' && '$js' in disabledRaw ? undefined : Boolean(disabledRaw)),
    disabledExpr: disabledRaw !== null && typeof disabledRaw === 'object' && '$js' in disabledRaw ? disabledRaw.$js : null,
    hasConfig: mapGet(node, 'config') !== undefined,
    configNode: mapGet(node, 'config'),
    _node: node,
  }
}

/**
 * 递归读取 preset 的插件行（含 group 行内部的行）。
 * 行列表位于 config.plugins（数组），或 group 行的 config 本身是数组。
 * 返回扁平列表（带 depth/parent），顺序即文档顺序。
 */
export function readPresetRows(lc, pluginsNode, depth = 0, parent = null, out = []) {
  if (!isSeq(pluginsNode)) return out
  for (const item of pluginsNode.items) {
    const row = readRowNode(lc, item)
    if (row === null) continue
    row.depth = depth
    row.parent = parent
    out.push(row)
    if (row.configNode !== undefined) {
      if (isSeq(row.configNode)) readPresetRows(lc, row.configNode, depth + 1, row.id ?? parent, out)
      else if (isMap(row.configNode)) {
        const inner = mapGet(row.configNode, 'plugins')
        if (isSeq(inner)) readPresetRows(lc, inner, depth + 1, row.id ?? parent, out)
      }
    }
  }
  return out
}

/**
 * 解析一份 Loader patch 文档（cordis.patch.yml 或官方 shipped preset patch）。
 * 返回 { ok, error?, overrides:[], insertions:[], presets:[], raw }。
 *  - overrides: 顶层带 id 的覆盖项（不含 insert 行）
 *  - insertions: 顶层 insert 的行
 *  - presets: 顶层覆盖项或 insert 行里 config.plugins 存在 / id 以 preset- 开头的项
 */
export function readPatch(text) {
  const parsed = parseYamlDoc(text)
  if (!parsed.ok) return { ok: false, error: parsed.error ?? parsed.errors.join('; '), errors: parsed.errors, overrides: [], insertions: [], presets: [] }
  const { doc, lc } = parsed
  const root = doc.contents
  const out = { ok: true, warnings: parsed.warnings, overrides: [], insertions: [], presets: [], topLevelCount: 0 }
  if (root === null || root === undefined) return { ...out, empty: true }
  if (!isSeq(root)) return { ok: false, error: 'patch root is not a YAML sequence', overrides: [], insertions: [], presets: [] }
  out.topLevelCount = root.items.length
  root.items.forEach((item, index) => {
    if (!isMap(item)) return
    const insertNode = mapGet(item, 'insert')
    if (isSeq(insertNode)) {
      for (const sub of insertNode.items) {
        const row = readRowNode(lc, sub)
        if (row === null) continue
        row.form = 'insert'
        row.index = index
        out.insertions.push(row)
        maybePreset(out, lc, row)
      }
      return
    }
    const row = readRowNode(lc, item)
    if (row === null) return
    row.form = 'override'
    row.index = index
    row.rawKeys = item.items.map((p) => (p.key && typeof p.key === 'object' && 'value' in p.key ? p.key.value : p.key))
    out.overrides.push(row)
    maybePreset(out, lc, row)
  })
  return out
}

function maybePreset(out, lc, row) {
  const cfg = row.configNode
  let presetId = null
  let order = null
  let pluginsNode
  if (isMap(cfg)) {
    const idV = scalarValue(mapGet(cfg, 'id'))
    const orderV = scalarValue(mapGet(cfg, 'order'))
    if (typeof idV === 'string') presetId = idV
    if (typeof orderV === 'number') order = orderV
    pluginsNode = mapGet(cfg, 'plugins')
  }
  const looksPreset = (typeof row.id === 'string' && row.id.startsWith('preset-')) || isSeq(pluginsNode)
  if (!looksPreset) return
  const rows = readPresetRows(lc, pluginsNode)
  out.presets.push({
    patchRowId: row.id,
    presetId,
    order,
    line: row.line,
    form: row.form,
    declaredName: row.name,
    rows,
    topLevelIds: rows.filter((r) => r.depth === 0).map((r) => r.id).filter((x) => typeof x === 'string'),
    allIds: rows.map((r) => r.id).filter((x) => typeof x === 'string'),
  })
}

/** 宽松读取整份 YAML 为 JS 值（workspace yaml / lockfile 等）。失败返回 {ok:false}。 */
export function readYamlValue(text) {
  const parsed = parseYamlDoc(text)
  if (!parsed.ok) return { ok: false, error: parsed.error ?? parsed.errors.join('; '), errors: parsed.errors }
  try {
    const value = parsed.doc.toJS()
    return { ok: true, value, warnings: parsed.warnings }
  } catch (error) {
    return { ok: false, error: String(error?.message ?? error), errors: [String(error?.message ?? error)] }
  }
}

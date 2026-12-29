#!/usr/bin/env node
/**
 * M1 版本知识库生成器（离线、可重跑）。
 *
 * 输入：本机 020/_research 的 0.4.0 发行说明、官方升级指南、官方包 README。
 * 输出：data/versions/*.json（结构化、带出处行号；提交进仓库，插件运行时直接读取）。
 *
 * 用法：node scripts/build-version-kb.mjs [--research <dir>]
 * 默认 research 目录：I:/agent统筹规划/020/_research（可用 --research 或 COMPAT_RESEARCH_DIR 覆盖）
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const argv = process.argv.slice(2)
const arg = (name) => { const i = argv.indexOf(`--${name}`); return i >= 0 ? argv[i + 1] : undefined }
const research = arg('research') ?? process.env.COMPAT_RESEARCH_DIR ?? 'I:/agent统筹规划/020/_research'
const outDir = path.join(root, 'data', 'versions')
const guideDir = path.join(research, 'dsh-0.4.0-rc.1', 'package', 'docs', 'upgrade-guide')
const guideReadme = path.join(guideDir, 'README.md')

const VERSIONS = [
  { version: '0.3.0-rc.5', baseline: true },
  { version: '0.4.0-alpha.1', releaseFile: 'release-dsh-v0.4.0-alpha.1.md', guideScope: 'v0.4.0-alpha.1' },
  { version: '0.4.0-alpha.2', releaseFile: 'release-dsh-v0.4.0-alpha.2.md', guideScope: 'v0.4.0-alpha.2' },
  { version: '0.4.0-alpha.3', releaseFile: 'release-dsh-v0.4.0-alpha.3.md', guideScope: 'v0.4.0-alpha.3' },
  { version: '0.4.0-rc.1', releaseFile: 'release-dsh-v0.4.0-rc.1.md', guideScope: 'v0.4.0-alpha.1,v0.4.0-alpha.2,v0.4.0-alpha.3' },
]

function channelOf(version) {
  if (version.includes('-alpha.')) return 'alpha'
  if (version.includes('-rc.')) return 'rc'
  return 'stable'
}

function parseRelease(file, version) {
  const text = fs.readFileSync(path.join(research, file), 'utf8')
  const lines = text.split(/\r?\n/u)
  const sections = []
  let summary = ''
  let current = null
  let ended = false
  const sectionMap = { 新增功能: 'features', 体验优化: 'improvements', 问题修复: 'fixes', 其他变更: 'changes' }
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i]
    const line = raw.trim()
    if (ended) break
    if (/^<h3 id="en-/u.test(line) || /^This (?:first |release |is )/u.test(line)) { ended = true; break }
    if (line === '' || line.startsWith('[中文]')) continue
    let title = null
    let m = /^<h3 id="cn-[^"]+">(.+?)<\/h3>$/u.exec(line)
    if (m) title = m[1]
    else if ((m = /^###\s+(.+)$/u.exec(line))) title = m[1].trim()
    if (title !== null) {
      const key = sectionMap[title] ?? 'other'
      current = { key, titleZh: title, items: [] }
      sections.push(current)
      continue
    }
    if (line.startsWith('- ')) {
      let item = line.slice(2).trim()
      // 去掉末尾的 @author 归属
      item = item.replace(/\s+@[A-Za-z0-9_-]+(?:,\s*@[A-Za-z0-9_-]+)*\s*$/u, '').trim()
      if (current) current.items.push({ text: item, line: i + 1 })
      else { summary = summary ? `${summary} ${item}` : item }
      continue
    }
    if (current === null && !summary) summary = line
  }
  const counts = {}
  for (const s of sections) counts[s.key] = (counts[s.key] ?? 0) + s.items.length
  return { summary: summary || '', sections, counts }
}

const AREA_RULES = [
  [/cordis|ctx\.|service key|event|std:timer|timer/iu, 'cordis'],
  [/agent|subagent|workflow|ralph|agentfactory|agents\.create/iu, 'agent'],
  [/session|fork|transcript|history/iu, 'session'],
  [/workspace|worktree/iu, 'workspace'],
  [/client|conversation|scroll|menu|sidebar|slot|ui-commands|composer|render|transcript width/iu, 'client-ui'],
  [/ptc|scoped-repl|run_code|repl/iu, 'ptc'],
  [/llm|model|messagesourcemap|type map|prompt/iu, 'llm'],
  [/plugin|preset|registry|tool-presentation|profile|composition|config/iu, 'plugin-config'],
  [/forge|github/iu, 'forge'],
  [/credential|secret|auth/iu, 'security'],
  [/storage|persist/iu, 'storage'],
]

function templateHintOf(hay) {
  const rules = [
    [/agentcarrier|scopeTarget/iu, 'codemod:agent-carrier-scope-target'],
    [/std:timer|timer service moves/iu, 'codemod:timer-to-std-timer'],
    [/eventoptions|ctx\.on\(\)|ctx\.once\(\)/iu, 'codemod:event-options-object'],
    [/associated service keys|service key separator/iu, 'codemod:service-key-colon'],
    [/agentfactory\.start/iu, 'codemod:agentfactory-start'],
    [/ctx\.agents|agents\.create/iu, 'codemod:agents-create'],
    [/messagesourcemap|llm map entries|llm\/types/iu, 'codemod:message-source-map-types'],
    [/workflow|ralph/iu, 'manual:remove-workflow-ralph'],
    [/structured.?output|structured-output/iu, 'manual:subagent-final-reply'],
    [/tool registry|tool-presentation|declare .*registry|native or ptc/iu, 'manual:tool-registry-declaration'],
    [/workspace\/session-stop/iu, 'codemod:workspace-session-stop-list'],
    [/workspace.?files|workspacelocation/iu, 'codemod:workspace-files-location'],
    [/session\/search/iu, 'manual:session-search-stream'],
    [/forge/iu, 'manual:forge-subservices'],
    [/ptc|scoped-repl/iu, 'manual:ptc-scoped-repl'],
    [/compaction/iu, 'config:compaction-pressure-trigger'],
    [/auxiliary model|auxiliary-model/iu, 'config:auxiliary-model'],
  ]
  for (const [re, hint] of rules) if (re.test(hay)) return hint
  return 'manual-review'
}

function analyzeEntry(item, summaryEn, summaryZh, guideZh) {
  const hay = `${item} ${summaryEn} ${summaryZh}`
  const areas = []
  for (const [re, area] of AREA_RULES) if (re.test(hay) && !areas.includes(area)) areas.push(area)
  if (areas.length === 0) areas.push('other')
  const severity = /(移除|不再|必须|破坏|removed|no longer|must |breaking)/iu.test(hay) ? 'breaking' : 'behavior'
  const packages = [...new Set((`${hay} ${guideZh}`.match(/@deepseek-ai\/[a-z0-9-]+/gu) ?? []))].slice(0, 12)
  const configKeys = [...new Set((guideZh.match(/`([a-zA-Z][A-Za-z0-9]*(?:\.[A-Za-z0-9]+)+)`/gu) ?? []).map((s) => s.slice(1, -1)))].slice(0, 12)
  return { areas, severity, templateHint: templateHintOf(hay), packages, configKeys }
}

function parseGuide() {
  const lines = fs.readFileSync(guideReadme, 'utf8').split(/\r?\n/u)
  const byScope = new Map()
  let scope = null
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim()
    let hm = /^##\s+(v\S+)$/u.exec(line)
    if (hm) { scope = hm[1]; continue }
    if (scope === null || !/^v0\.4\.0-alpha\.[123]$/u.test(scope)) continue
    if (!line.startsWith('|')) continue
    if (line.startsWith('| ---') || line.startsWith('| Item |')) continue
    // | Item | SummaryEn | SummaryZh | [en 相对路径](...) | [zh 相对路径](...) |
    // 注意：第 4/5 列的链接文字是文件路径本身（不是 "English"/"中文" 字样）。
    const m = /^\|\s*(.*?)\s*\|\s*(.*?)\s*\|\s*(.*?)\s*\|\s*\[[^\]]+\]\(([^)]+)\)\s*\|\s*\[[^\]]+\]\(([^)]+)\)\s*\|\s*$/u.exec(line)
    if (!m) continue
    const [, item, summaryEn, summaryZh, enLink, zhLink] = m
    const guideZhPath = path.join(guideDir, zhLink)
    let guideZh = ''
    try { guideZh = fs.readFileSync(guideZhPath, 'utf8') } catch { /* leave empty */ }
    const id = enLink.split('/')[1] ?? `entry-${i + 1}`
    const entry = {
      id,
      scopeVersion: scope,
      item,
      summaryEn: summaryEn.trim(),
      summaryZh: summaryZh.trim(),
      links: { en: enLink, zh: zhLink },
      source: { file: 'dsh-0.4.0-rc.1/package/docs/upgrade-guide/README.md', line: i + 1 },
      guideZh,
      affects: analyzeEntry(item, summaryEn, summaryZh, guideZh),
    }
    if (!byScope.has(scope)) byScope.set(scope, [])
    byScope.get(scope).push(entry)
  }
  return byScope
}

function buildPackageDocs() {
  const pkgsDir = path.join(research, 'pkgs')
  const out = []
  let dirs = []
  try { dirs = fs.readdirSync(pkgsDir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort() } catch { return out }
  for (const dir of dirs) {
    const pkgDir = path.join(pkgsDir, dir, 'package')
    let manifest = null
    try { manifest = JSON.parse(fs.readFileSync(path.join(pkgDir, 'package.json'), 'utf8')) } catch { /* skip */ }
    const zh = path.join(pkgDir, 'README.zh.md')
    const en = path.join(pkgDir, 'README.md')
    const chosen = fs.existsSync(zh) ? zh : fs.existsSync(en) ? en : null
    if (chosen === null) continue
    const text = fs.readFileSync(chosen, 'utf8')
    const lines = text.split(/\r?\n/u)
    let title = manifest?.name ?? dir
    let summary = ''
    const headings = []
    for (const line of lines) {
      const t = line.trim()
      if (/^#\s+/u.test(t) && title === (manifest?.name ?? dir)) { title = t.replace(/^#\s+/u, ''); continue }
      const h = /^#{2,3}\s+(.+)$/u.exec(t)
      if (h) { if (headings.length < 14 && !headings.includes(h[1].trim())) headings.push(h[1].trim()); continue }
      if (!summary && t && !t.startsWith('```') && !t.startsWith('|') && !t.startsWith('<') && !t.startsWith('![')) summary = t.slice(0, 400)
    }
    out.push({
      package: manifest?.name ?? dir, version: manifest?.version ?? null,
      dir: `pkgs/${dir}/package`, title, summary, headings,
      readme: `pkgs/${dir}/package/${path.basename(chosen)}`, readmeBytes: Buffer.byteLength(text),
    })
  }
  return out
}

function main() {
  fs.mkdirSync(outDir, { recursive: true })
  const byScope = parseGuide()
  const allGuideEntries = [...byScope.values()].flat()
  const pkgDocs = buildPackageDocs()
  const index = { schemaVersion: 1, generatedAt: new Date().toISOString(), baseline: '0.3.0-rc.5', sourceResearch: research, versions: [], guideEntryCount: allGuideEntries.length, packageDocCount: pkgDocs.length }
  for (const v of VERSIONS) {
    let doc
    if (v.baseline) {
      doc = {
        schemaVersion: 1, version: v.version, channel: channelOf(v.version), publishedAt: null, baseline: true,
        summary: '当前运行并已验证的基线版本（lastAdapted 初值 0.3.0-rc.5）。本版本不需要适配；后续候选只考虑 semver 高于它的版本。',
        sections: [], counts: {}, importantChanges: [], guideEntries: [], packageDocs: [],
        sources: [],
      }
    } else {
      const rel = parseRelease(v.releaseFile, v.version)
      const scopes = v.guideScope.split(',')
      // rc.1 挂全量 28 条累积影响面；alphaN 只挂「离开本版本」的 outgoing 子集（不重复存两份）。
      const guideEntries = v.version === '0.4.0-rc.1' ? allGuideEntries : []
      const outgoingGuideEntries = v.version === '0.4.0-rc.1' ? [] : allGuideEntries.filter((e) => scopes.includes(e.scopeVersion))
      // 重要开发变更：sections.changes 全部 + 其它 section 里提到「升级指南/迁移」的条目
      const importantChanges = []
      for (const s of rel.sections) {
        for (const it of s.items) {
          if (s.key === 'changes' || /升级指南|迁移|手动|按指南/u.test(it.text)) {
            importantChanges.push({ text: it.text, section: s.key, sourceLine: it.line })
          }
        }
      }
      doc = {
        schemaVersion: 1, version: v.version, channel: channelOf(v.version), publishedAt: null, baseline: false,
        summary: rel.summary,
        counts: rel.counts,
        sections: rel.sections,
        importantChanges,
        guideEntries,
        outgoingGuideEntries,
        packageDocs: v.version === '0.4.0-rc.1' ? pkgDocs : [],
        sources: [
          { file: v.releaseFile, kind: 'release-notes' },
          ...(guideEntries.length ? [{ file: 'dsh-0.4.0-rc.1/package/docs/upgrade-guide/README.md', kind: 'upgrade-guide', count: guideEntries.length, scopes }] : []),
          ...(outgoingGuideEntries.length ? [{ file: 'dsh-0.4.0-rc.1/package/docs/upgrade-guide/README.md', kind: 'outgoing-upgrade-guide', count: outgoingGuideEntries.length, scopes }] : []),
        ],
        notes: v.version === '0.4.0-rc.1'
          ? ['rc.1 发行说明汇总了自 v0.3.0-rc.5 以来的变更；升级指南 28 条按「离开版本」归档（scopeVersion=v0.4.0-alpha.1/.2/.3），全部挂在这里作为累积影响面。']
          : [`本版本 release notes 对应 alpha 变更；升级指南条目按 scopeVersion 归档，outgoingGuideEntries 是离开本版本时需要看的条目。`],
      }
    }
    const file = `${v.version}.json`
    fs.writeFileSync(path.join(outDir, file), JSON.stringify(doc, null, 2) + '\n', 'utf8')
    index.versions.push({ version: v.version, channel: channelOf(v.version), file, baseline: Boolean(v.baseline), counts: doc.counts, guideEntries: doc.guideEntries.length, packageDocs: doc.packageDocs.length })
    console.log(`${v.version}: sections=${Object.entries(doc.counts).map(([k, n]) => `${k}=${n}`).join(' ')} guideEntries=${doc.guideEntries.length} pkgDocs=${doc.packageDocs.length}`)
  }
  fs.writeFileSync(path.join(outDir, 'index.json'), JSON.stringify(index, null, 2) + '\n', 'utf8')
  console.log(`wrote ${index.versions.length} version files + index.json to ${outDir}; guide entries=${allGuideEntries.length}; package docs=${pkgDocs.length}`)
}
main()

/**
 * 报告持久化：只写本插件自己的数据目录（$DSH_HOME/dsh-plugin-compat-doctor/）。
 * 报告带时间戳；latest.* 为最新副本；history.json 记录索引。
 * 绝不写真实 profile，也不读取/写入凭据。
 */
import fs from 'node:fs'
import path from 'node:path'

export function reportsDir(dataDir) {
  return path.join(dataDir, 'reports')
}

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true })
}

function stamp(iso) {
  return String(iso ?? new Date().toISOString()).replace(/[:.]/gu, '-')
}

export function persistReport({ dataDir, report, markdown, maxHistory = 30 }) {
  if (!dataDir) return { persisted: false, reason: 'no dataDir' }
  const dir = reportsDir(dataDir)
  ensureDir(dir)
  const ts = stamp(report.collectedAt)
  const jsonFile = `report-${ts}.json`
  const mdFile = `report-${ts}.md`
  const result = { persisted: true, dataDir, reportsDir: dir, jsonPath: path.join(dir, jsonFile), markdownPath: path.join(dir, mdFile), latestJson: path.join(dataDir, 'latest.json'), latestMarkdown: path.join(dataDir, 'latest.md') }
  // 让落盘的 JSON 也带上自己的存放位置（写入前先挂到报告对象上）。
  report.outputs = result
  fs.writeFileSync(path.join(dir, jsonFile), JSON.stringify(report, null, 2), 'utf8')
  fs.writeFileSync(path.join(dir, mdFile), markdown, 'utf8')
  fs.writeFileSync(path.join(dataDir, 'latest.json'), JSON.stringify(report, null, 2), 'utf8')
  fs.writeFileSync(path.join(dataDir, 'latest.md'), markdown, 'utf8')

  const historyPath = path.join(dataDir, 'history.json')
  let history = []
  try { history = JSON.parse(fs.readFileSync(historyPath, 'utf8')) } catch { history = [] }
  if (!Array.isArray(history)) history = []
  history.unshift({
    collectedAt: report.collectedAt, file: jsonFile, markdownFile: mdFile,
    status: report.summary.status, counts: report.summary.counts,
    blockers: report.blockers.length, warnings: report.warnings.length,
    source: report.source, trigger: report.trigger,
    runtime: report.runtime.version,
  })
  if (history.length > maxHistory) history = history.slice(0, maxHistory)
  fs.writeFileSync(historyPath, JSON.stringify(history, null, 2), 'utf8')
  return result
}

export function readLatestReport(dataDir) {
  if (!dataDir) return null
  try { return JSON.parse(fs.readFileSync(path.join(dataDir, 'latest.json'), 'utf8')) } catch { return null }
}

export function readLatestMarkdown(dataDir) {
  if (!dataDir) return null
  try { return fs.readFileSync(path.join(dataDir, 'latest.md'), 'utf8') } catch { return null }
}

export function readHistory(dataDir) {
  if (!dataDir) return []
  try { const h = JSON.parse(fs.readFileSync(path.join(dataDir, 'history.json'), 'utf8')); return Array.isArray(h) ? h : [] } catch { return [] }
}

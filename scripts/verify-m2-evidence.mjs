#!/usr/bin/env node
/**
 * M2 证据自校验（本地工具；证据目录 docs/m2-evidence/ 不入公开库）。
 *
 * 对每个 docs/m2-evidence/<slug>/manifest.json 校验：
 *   - 必填元数据：id/plugin/pluginVersion/scenario/client/capturedAt/status/screenshot/assertions
 *   - client.kind 明确（真实 Web/桌面，不可为 mock）；client.notMock !== false
 *   - capturedAt 可被 Date 解析；status ∈ pass|fail|blocked
 *   - assertions 数组非空，每项带 id/type/expected/observed(或 actual)/pass
 *   - 截图文件存在且 bytes、sha256 与 manifest 一致（防止图与声明不符）
 *   - 图片尺寸可解析（PNG 头）且与 manifest width/height 一致
 *   - manifest 不包含常见凭据字段/值（cookie 头、Bearer token、gho_/ghp_/sk- 等）；token 计数（只读说明）不计
 * 退出码：全部通过 0；否则 1，并列出失败原因。
 *
 * 用法：node scripts/verify-m2-evidence.mjs [--dir docs/m2-evidence] [--json]
 */
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const argv = process.argv.slice(2)
const arg = (name) => { const i = argv.indexOf(`--${name}`); return i >= 0 ? argv[i + 1] : undefined }
const baseDir = path.resolve(root, arg('dir') ?? 'docs/m2-evidence')
const asJson = argv.includes('--json')

const results = []
let failed = 0

function walkManifests(dir) {
  const out = []
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, ent.name)
    if (ent.isDirectory()) out.push(...walkManifests(p))
    else if (ent.name === 'manifest.json') out.push(p)
  }
  return out
}

function pngSize(file) {
  const buf = fs.readFileSync(file)
  if (buf.length < 24 || buf[0] !== 0x89 || buf[1] !== 0x50 || buf[2] !== 0x4e || buf[3] !== 0x47) return null
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) }
}

function scanSecrets(text) {
  const hits = []
  if (/dsh-auth-[A-Za-z0-9_-]{12,}/u.test(text)) hits.push('dsh-auth token literal')
  if (/\b(?:gho|ghp|ghs|github_pat)_[A-Za-z0-9_]{20,}\b/u.test(text)) hits.push('GitHub token literal')
  if (/\bsk-[A-Za-z0-9]{20,}\b/u.test(text)) hits.push('sk- secret literal')
  if (/-----BEGIN [A-Z ]*PRIVATE KEY-----/u.test(text)) hits.push('private key')
  if (/(?:cookie|authorization)\s*[:=]\s*["']?(?:Bearer\s+)?[A-Za-z0-9._-]{16,}/iu.test(text)) hits.push('cookie/authorization value')
  return hits
}

const manifests = fs.existsSync(baseDir) ? walkManifests(baseDir) : []
if (manifests.length === 0) {
  console.error(`no manifest.json found under ${baseDir}`)
  process.exit(1)
}

for (const mf of manifests) {
  const dir = path.dirname(mf)
  const problems = []
  let m = null
  try { m = JSON.parse(fs.readFileSync(mf, 'utf8')) } catch (e) { problems.push(`manifest not valid JSON: ${e.message}`) }
  if (m) {
    for (const k of ['id', 'plugin', 'pluginVersion', 'scenario', 'capturedAt', 'status', 'client', 'screenshot']) if (m[k] === undefined || m[k] === null || m[k] === '') problems.push(`missing field: ${k}`)
    if (!['pass', 'fail', 'blocked'].includes(m.status)) problems.push(`bad status: ${m.status}`)
    if (Number.isNaN(Date.parse(m.capturedAt))) problems.push(`bad capturedAt: ${m.capturedAt}`)
    if (!m.client || typeof m.client.kind !== 'string' || m.client.kind.length < 5) problems.push('client.kind missing')
    if (m.client && m.client.notMock === false) problems.push('client is marked mock')
    if (!Array.isArray(m.assertions) || m.assertions.length === 0) problems.push('assertions empty')
    else for (const [i, a] of m.assertions.entries()) {
      for (const k of ['id', 'type', 'expected', 'pass']) if (a[k] === undefined) problems.push(`assertion[${i}] missing ${k}`)
      if (a.observed === undefined && a.actual === undefined) problems.push(`assertion[${i}] missing observed/actual`)
      if (a.pass !== true && m.status === 'pass') problems.push(`assertion ${a.id} did not pass but manifest status=pass`)
    }
    if (m.screenshot) {
      const shot = path.join(dir, m.screenshot.file)
      if (!fs.existsSync(shot)) problems.push(`screenshot missing: ${m.screenshot.file}`)
      else {
        const buf = fs.readFileSync(shot)
        const bytes = buf.length
        const sha = crypto.createHash('sha256').update(buf).digest('hex')
        if (m.screenshot.bytes !== bytes) problems.push(`screenshot bytes mismatch: manifest ${m.screenshot.bytes} actual ${bytes}`)
        if (m.screenshot.sha256 !== sha) problems.push(`screenshot sha256 mismatch: manifest ${m.screenshot.sha256} actual ${sha}`)
        const dim = pngSize(shot)
        if (!dim) problems.push('screenshot is not a PNG')
        else if (m.screenshot.width !== dim.width || m.screenshot.height !== dim.height) problems.push(`screenshot dims mismatch: manifest ${m.screenshot.width}x${m.screenshot.height} actual ${dim.width}x${dim.height}`)
      }
    }
    for (const h of scanSecrets(JSON.stringify(m))) problems.push(`secret-like content in manifest: ${h}`)
  }
  const res = { id: m?.id ?? path.relative(root, mf), plugin: m?.plugin ?? null, version: m?.pluginVersion ?? null, capturedAt: m?.capturedAt ?? null, status: m?.status ?? 'invalid', assertions: m?.assertions?.length ?? 0, assertionsPassed: Array.isArray(m?.assertions) ? m.assertions.filter((a) => a.pass === true).length : 0, screenshot: m?.screenshot?.file ?? null, clientKind: m?.client?.kind ?? null, problems, ok: problems.length === 0 }
  if (!res.ok) failed++
  results.push(res)
}

if (asJson) console.log(JSON.stringify({ ok: failed === 0, evidenceDir: baseDir, count: results.length, results }, null, 2))
else {
  for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'} | ${r.id} | ${r.plugin}@${r.version} | ${r.assertionsPassed}/${r.assertions} assertions | ${r.status} | ${r.capturedAt} | ${r.screenshot}${r.problems.length ? `\n  - ${r.problems.join('\n  - ')}` : ''}`)
  console.log(`\n${results.length} manifest(s); ${failed === 0 ? 'all verified' : `${failed} failed`}`)
}
process.exit(failed === 0 ? 0 : 1)

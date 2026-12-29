#!/usr/bin/env node
/**
 * M3 离线适配准备：对 16 个自有插件的 dsh-0.4.0-rc.1 工作树/快照只读扫描，
 * 用 0.4.0-rc.1 KB（28 条指南）生成逐插件 adaptation plan（只读；不写任何插件文件）。
 * 用法：node scripts/m3-plan-worktrees.mjs [--out docs/m3-adaptation-plan-0.4.0-rc.1/plan.json]
 */
import fs from 'node:fs'
import path from 'node:path'
import { planRepo, loadTargetKB } from '../lib/adaptation/engine.js'

const base = 'I:/agent/m3-worktrees/0.4.0-rc.1'
const repos = [
  { name: '@local/dsh-plugin-compat-doctor', path: `${base}/dsh-plugin-compat-doctor`, kind: 'worktree' },
  { name: '@local/dsh-prompt-studio', path: `${base}/dsh-prompt-studio`, kind: 'worktree' },
  { name: 'dsh-plugin-context-layers', path: `${base}/dsh-plugin-context-layers/dsh-plugin-context-layers`, kind: 'worktree(subdir)' },
  { name: 'dsh-engineering-team', path: `${base}/dsh-engineering-team`, kind: 'worktree' },
  { name: 'dsh-plugin-explainer', path: `${base}/dsh-plugin-explainer`, kind: 'worktree' },
  { name: 'dsh-chat-lite', path: `${base}/dsh-chat-lite`, kind: 'worktree' },
  { name: 'dsh-plugin-cookie-whitelist', path: `${base}/dsh-plugin-cookie-whitelist`, kind: 'worktree' },
  { name: 'dsh-plugin-chat-export', path: `${base}/dsh-plugin-chat-export`, kind: 'worktree' },
  { name: 'dsh-resource-guard', path: `${base}/dsh-resource-guard`, kind: 'worktree' },
  { name: 'dsh-plugin-sandbox-mode', path: `${base}/dsh-plugin-sandbox-mode`, kind: 'worktree' },
  { name: 'dsh-video-localmodel', path: `${base}/dsh-video-localmodel`, kind: 'worktree' },
  { name: 'dsh-plugin-ollama-bridge', path: `${base}/dsh-plugin-ollama-bridge`, kind: 'clone+newbranch' },
  { name: 'dsh-plugin-mail-triage', path: `${base}/dsh-plugin-mail-triage`, kind: 'clone+newbranch' },
  { name: '@local/dsh-expert-consult', path: `${base}/_local-only-snapshots/dsh-expert-consult`, kind: 'snapshot-no-git' },
  { name: '@local/dsh-ui-spacing', path: `${base}/_local-only-snapshots/dsh-ui-spacing`, kind: 'snapshot-no-git' },
  { name: '@local/windows-desktop-consent', path: `${base}/_local-only-snapshots/windows-desktop-consent`, kind: 'snapshot-no-git' },
]
const argv = process.argv.slice(2); const arg = (n, d) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : d }
const out = arg('out', 'docs/m3-adaptation-plan-0.4.0-rc.1/plan.json')
const kb = loadTargetKB('0.4.0-rc.1')
fs.mkdirSync(path.dirname(out), { recursive: true })
const plans = []
for (const r of repos) {
  // self plugin: 以独立别名扫描（绕开引擎默认 self-skip）；忽略 index.js 工具描述中的示例字串噪声由人工判定
  const scanName = r.name === '@local/dsh-plugin-compat-doctor' ? '@local/dsh-plugin-compat-doctor-self-adapt' : r.name
  const p = planRepo({ kb, repo: { name: scanName, path: r.path, ownedBy: 'wth373737', autoEligible: true }, maxFiles: 300 })
  p.name = r.name; p.kind = r.kind
  plans.push(p)
}
const result = { schemaVersion: 1, generatedAt: new Date().toISOString(), targetVersion: '0.4.0-rc.1', kbGuides: kb.guideEntries.length, mode: 'offline-read-only-plan', repos: plans.map((p) => ({ name: p.name, kind: p.kind, repoPath: p.repoPath, status: p.status, filesScanned: p.filesScanned, auto: p.proposedChanges.length, manual: p.manualReview.length, uncertain: p.uncertain.length, risk: p.riskSummary, proposedChanges: p.proposedChanges, manualReview: p.manualReview, uncertain: p.uncertain })) }
fs.writeFileSync(out, JSON.stringify(result, null, 2) + '\n', 'utf8')
for (const p of plans) console.log(`${p.name} [${p.kind}] files=${p.filesScanned} auto=${p.proposedChanges.length} manual=${p.manualReview.length} uncertain=${p.uncertain.length} risk=${p.riskSummary?.highest}`)

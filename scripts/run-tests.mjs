#!/usr/bin/env node
/**
 * `node --test` 启动器：定位一份可用的 `yaml` 包（插件运行时从 DSH 安装目录解析；
 * 纯 node 测试时从 npx 缓存 / 显式环境变量解析），然后交给 Node 内置 test runner。
 *
 * 用法：node scripts/run-tests.mjs   （或 npm test）
 */
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const env = { ...process.env }

function findYaml() {
  const candidates = []
  if (env.COMPAT_DOCTOR_YAML_PATH) candidates.push(env.COMPAT_DOCTOR_YAML_PATH)
  const local = env.LOCALAPPDATA
  if (local) {
    const npx = path.join(local, 'npm-cache', '_npx')
    if (fs.existsSync(npx)) {
      for (const dir of fs.readdirSync(npx)) {
        const y = path.join(npx, dir, 'node_modules', 'yaml')
        if (fs.existsSync(path.join(y, 'package.json'))) candidates.push(y)
      }
    }
  }
  if (env.DSH_INSTALL_DIR) candidates.push(path.join(env.DSH_INSTALL_DIR, '..', '..', 'yaml'))
  for (const c of candidates) {
    try {
      if (fs.existsSync(path.join(c, 'package.json'))) return c
    } catch { /* next */ }
  }
  return null
}

const yamlDir = findYaml()
if (yamlDir) {
  env.COMPAT_DOCTOR_YAML_PATH = yamlDir
} else {
  console.error('[run-tests] 未找到 yaml 包：请设置 COMPAT_DOCTOR_YAML_PATH=<yaml 包目录或 package.json>')
}

const testFiles = fs.readdirSync(path.join(root, 'test')).filter((f) => f.endsWith('.test.mjs')).sort().map((f) => path.join('test', f))
const res = spawnSync(process.execPath, ['--test', ...testFiles], { cwd: root, env, stdio: 'inherit' })
process.exit(res.status ?? 1)

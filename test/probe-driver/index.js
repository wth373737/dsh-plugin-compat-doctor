/**
 * Probe-only driver（不随插件发布）。
 * 在隔离探针进程里，等 Host 稳定后通过 ctx.get('tools').get(name) 取出已注册的
 * compat_status / compat_report / compat_check 定义并真实执行，结果写到
 * $DSH_HOME/compat-probe-driver-result.json（探针自己的 home）。
 * 目的：证明“工具真的注册了、execute 可被调用并返回业务 JSON”。
 * 不修改真实 profile；只安装在探针 profile。
 */
import fs from 'node:fs'
import path from 'node:path'

export const name = 'compat-probe-driver'
export const inject = ['tools']

export function apply(ctx) {
  const dshHome = process.env.DSH_HOME ?? ''
  const outFile = path.join(dshHome, 'compat-probe-driver-result.json')

  const timer = setTimeout(async () => {
    const results = { at: new Date().toISOString(), dshHome, calls: [] }
    try {
      const tools = ctx.get('tools')
      const plan = [
        { name: 'compat_status', args: {} },
        { name: 'compat_report', args: { format: 'summary' } },
        { name: 'compat_check', args: {} },
        { name: 'compat_report', args: { format: 'history' } },
      ]
      for (const step of plan) {
        try {
          const def = tools.get(step.name)
          const fn = def?.execute ?? def?.definition?.execute ?? def?.tool?.execute
          const recv = typeof def?.execute === 'function' ? def : (def?.definition ?? def?.tool ?? def)
          const entry = { name: step.name, args: step.args, found: def !== undefined, keys: def ? Object.keys(def) : null }
          if (typeof fn !== 'function') {
            entry.ok = false
            entry.error = 'execute not found on registry entry'
            results.calls.push(entry)
            continue
          }
          const started = Date.now()
          const value = await fn.call(recv, step.args, { signal: AbortSignal.timeout(120000) })
          entry.ok = true
          entry.ms = Date.now() - started
          entry.resultType = typeof value
          entry.preview = JSON.stringify(value).slice(0, 700)
          results.calls.push(entry)
        } catch (error) {
          results.calls.push({ name: step.name, args: step.args, ok: false, error: String(error?.stack ?? error).slice(0, 1200) })
        }
      }
    } catch (error) {
      results.error = String(error?.stack ?? error)
    }
    try { fs.writeFileSync(outFile, JSON.stringify(results, null, 2), 'utf8') } catch { /* ignore */ }
  }, 3500)

  if (typeof ctx.effect === 'function') ctx.effect(() => () => clearTimeout(timer))
}

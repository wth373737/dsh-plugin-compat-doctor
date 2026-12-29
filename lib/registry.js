/**
 * A5 — registry 更新候选（只读、可选）。只查询 npm metadata 作建议：
 * 不安装、不升级、不调用官方 listVersions（0.3 没有；0.4 起优先官方接口，由后续适配层接入）。
 */
import { evaluateDeclaration, sourceKind } from './checks/declarations.js'

function npmUrl(name) {
  return `https://registry.npmjs.org/${name.replace('/', '%2f')}`
}

export async function probeRegistry({ installed, runtimeVersion, fetchImpl = globalThis.fetch, timeoutMs = 4000 }) {
  const targets = installed.filter((p) => sourceKind(p.spec) === 'registry' && typeof p.name === 'string' && !p.name.startsWith('@deepseek-ai/'))
  const results = []
  let index = 0
  const workers = Array.from({ length: Math.min(4, Math.max(1, targets.length)) }, async () => {
    while (index < targets.length) {
      const pkg = targets[index++]
      const item = { name: pkg.name, installed: pkg.manifest?.version ?? null, latest: null, updateAvailable: null, latestAcceptsRuntime: null, acceptingCandidate: null, status: 'ok', error: null }
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), timeoutMs)
      try {
        const res = await fetchImpl(npmUrl(pkg.name), { signal: controller.signal, headers: { accept: 'application/vnd.npm.registry+json' } })
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        const data = await res.json()
        item.latest = data['dist-tags']?.latest ?? null
        item.updateAvailable = item.latest !== null && item.latest !== item.installed
        const latestManifest = item.latest ? data.versions?.[item.latest] : null
        if (latestManifest) item.latestAcceptsRuntime = evaluateDeclaration(latestManifest, runtimeVersion).accepted
        if (item.latestAcceptsRuntime !== true) {
          // 在全部版本里找一个接受当前运行时的最高版本
          const vers = Object.keys(data.versions ?? {})
          const accepted = vers.filter((v) => evaluateDeclaration(data.versions[v], runtimeVersion).accepted)
          accepted.sort((a, b) => {
            const pa = a.split('-')[0].split('.').map(Number); const pb = b.split('-')[0].split('.').map(Number)
            for (let i = 0; i < 3; i++) if (pa[i] !== pb[i]) return pa[i] - pb[i]
            return b.localeCompare(a)
          })
          item.acceptingCandidate = accepted.length ? accepted[accepted.length - 1] : null
        }
      } catch (error) {
        item.status = 'error'
        item.error = String(error?.name === 'AbortError' ? `timeout after ${timeoutMs}ms` : error?.message ?? error)
      } finally {
        clearTimeout(timer)
      }
      results.push(item)
    }
  })
  await Promise.all(workers)
  results.sort((a, b) => a.name.localeCompare(b.name))
  return { probedAt: new Date().toISOString(), source: 'https://registry.npmjs.org (read-only metadata)', runtimeVersion, results }
}

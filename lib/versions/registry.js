/**
 * M1：@deepseek-ai/dsh 在 npm registry 上的只读版本元数据扫描。
 * 只读 GET；不安装、不升级；结果由调用方决定是否缓存（registry-snapshot.json）。
 */

export const DSH_REGISTRY_URL = 'https://registry.npmjs.org/@deepseek-ai%2fdsh'

/**
 * @param fetchImpl 可注入（测试用 fake fetch）
 * @returns {{name:string, fetchedAt:string, source:string, distTags:object, latest:string|null, next:string|null, versions:{version:string,publishedAt:string|null,deprecated:string|null}[], times:object}}
 */
export async function probeHostRegistry({ fetchImpl = globalThis.fetch, timeoutMs = 9000, url = DSH_REGISTRY_URL } = {}) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const res = await fetchImpl(url, { method: 'GET', headers: { accept: 'application/vnd.npm.registry+json' }, signal: controller.signal })
    if (!res.ok) throw new Error(`HTTP ${res.status} from npm registry`)
    const data = await res.json()
    const distTags = data && typeof data['dist-tags'] === 'object' && data['dist-tags'] !== null ? { ...data['dist-tags'] } : {}
    const times = data && typeof data.time === 'object' && data.time !== null ? data.time : {}
    const versions = Object.keys(data?.versions && typeof data.versions === 'object' ? data.versions : {}).map((version) => ({
      version,
      publishedAt: typeof times[version] === 'string' ? times[version] : null,
      deprecated: typeof data.versions[version]?.deprecated === 'string' ? data.versions[version].deprecated : null,
    }))
    const pickTimes = {}
    for (const v of versions) if (v.publishedAt !== null) pickTimes[v.version] = v.publishedAt
    if (typeof times.created === 'string') pickTimes._created = times.created
    if (typeof times.modified === 'string') pickTimes._modified = times.modified
    return {
      name: '@deepseek-ai/dsh',
      fetchedAt: new Date().toISOString(),
      source: `${url}（只读 metadata GET）`,
      distTags,
      latest: typeof distTags.latest === 'string' ? distTags.latest : null,
      next: typeof distTags.next === 'string' ? distTags.next : null,
      versions: versions.sort((a, b) => a.version.localeCompare(b.version)),
      times: pickTimes,
    }
  } catch (error) {
    if (error?.name === 'AbortError') throw new Error(`registry 查询超时（${timeoutMs}ms）`)
    throw error
  } finally {
    clearTimeout(timer)
  }
}

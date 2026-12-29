/**
 * B3 — UI / 前端冲突与漂移（只做能自动断言的：bundle 入表 / 重复 / id 归属）。
 * 诚实分级：bundle 入表 ≠ UI 正常；真实渲染与交互需要人眼或桌面/浏览器验收（见 uiManualChecklist）。
 */
import { makeCheck } from '../check.js'

export const UI_MANUAL_CHECKLIST = Object.freeze([
  { id: 'B3.manual.slots', item: '各插件的侧栏入口 / 设置分区 / 会话面板是否真的渲染出来（入表只证明 JS bundle 被登记）' },
  { id: 'B3.manual.conflict', item: '两个插件是否注册了同一个 slot/key 或视觉上重叠（需要 Slots 检查 + 截图）' },
  { id: 'B3.manual.client', item: '浏览器控制台是否有 client.js 运行时报错；组件树是否正常挂载' },
  { id: 'B3.manual.change', item: '0.4 升级后：React 19、useTheme/usePresentation、sessionActivities、会话面板 indicator、settings.general.item 等前端破坏面（见 upgradeReadiness 的静态命中）' },
  { id: 'B3.manual.hmr', item: '改动 client.js 后 HMR 是否真的达到打开页面（刷新后验证，不以 bundle 入表代替）' },
])

/**
 * @param clientGraph  {entries:[{id, ...}], release?, rev?} | null
 * @param installed    [{name, manifest, spec, ...}] 已安装 bundle 列表
 */
export function checkClient({ clientGraph, installed }) {
  const expected = installed
    .filter((p) => p.manifest?.dsh?.client !== undefined && p.manifest?.dsh?.client !== null)
    .map((p) => ({ name: p.name, platform: p.manifest?.dsh?.client?.platform ?? null, immediately: p.manifest?.dsh?.client?.immediately === true }))
  const expectedWeb = expected.filter((e) => e.platform === 'web')
  if (installed.length === 0) {
    // 没有已安装清单时无法知道“谁应该入表”，不能把空集说成全部通过。
    return {
      check: makeCheck('B3.clientModules', 'Client bundle 入表 / 重复 / id', 'unknown', '没有已安装 bundle 清单（profile 目录未定位或 package.json 未读），无法判断哪些包应入表', {
        evidence: [clientGraph && Array.isArray(clientGraph.entries) ? `前端模块表有 ${clientGraph.entries.length} 个 entry，但缺少 installed 清单` : 'clientGraph 与 installed 清单都不可用'],
        data: { expected: [], manualChecklist: UI_MANUAL_CHECKLIST, note: '没有清单时不宣称入表通过' },
      }),
      data: { expected: [], entries: clientGraph?.entries?.length ?? 0, missing: [], duplicates: [], idAnomalies: [], manualChecklist: UI_MANUAL_CHECKLIST, note: '没有清单时不宣称入表通过' },
    }
  }
  if (!clientGraph || !Array.isArray(clientGraph.entries)) {
    return {
      check: makeCheck('B3.clientModules', 'Client bundle 入表 / 重复 / id', 'unknown', '没有拿到前端模块表（clientModules.graph() 不可用或调用失败）', {
        evidence: ['clientModules 服务缺失或 graph() 抛错；无法断言 Client bundle 是否入表'],
        data: { expected: expectedWeb, manualChecklist: UI_MANUAL_CHECKLIST, note: '仅自动断言入表/重复/id；渲染需人工验收' },
      }),
      data: { expected: expectedWeb, entries: 0, missing: [], duplicates: [], idAnomalies: [], manualChecklist: UI_MANUAL_CHECKLIST },
    }
  }
  const entries = clientGraph.entries.filter((e) => e && typeof e.id === 'string')
  const ids = entries.map((e) => e.id)
  const counts = new Map()
  for (const id of ids) counts.set(id, (counts.get(id) ?? 0) + 1)
  const duplicates = [...counts.entries()].filter(([, n]) => n > 1).map(([id, n]) => ({ id, count: n }))
  const idSet = new Set(ids)
  const missing = expectedWeb.filter((e) => !idSet.has(e.name)).map((e) => e.name)
  const nonWebExpected = expected.filter((e) => e.platform !== 'web')
  const knownPool = new Set([
    ...installed.map((p) => p.name),
    ...Object.keys(installed.runtimePackageNames ?? {}),
  ])
  const release = clientGraph.release ?? null
  const evidence = [
    `前端模块表 ${ids.length} 个 entry${release ? `（release=${typeof release === 'string' ? release : JSON.stringify(release).slice(0, 120)}）` : ''}`,
    `声明了 dsh.client 的已安装包 ${expected.length} 个（platform=web ${expectedWeb.length}）`,
    missing.length ? `✗ 声明了 web client 但未入表：${missing.join(', ')}` : `✓ ${expectedWeb.length} 个 web client 全部入表`,
    duplicates.length ? `✗ 重复模块 id：${duplicates.map((d) => `${d.id}×${d.count}`).join(', ')}` : '✓ 模块 id 无重复',
    nonWebExpected.length ? `平台非 web（不要求入 web 表）：${nonWebExpected.map((e) => `${e.name}(${e.platform ?? '?'})`).join(', ')}` : '',
  ].filter(Boolean)
  // id 归属：graph entry id 应能对应已安装/运行时自带包名
  const idAnomalies = ids.filter((id) => !knownPool.has(id) && !id.startsWith('@deepseek-ai/'))
  const status = missing.length > 0 || duplicates.length > 0 ? 'fail' : 'pass'
  const summary = status === 'fail'
    ? `前端模块表异常：${missing.length} 个应入表未入表，${duplicates.length} 个重复 id`
    : `${expectedWeb.length} 个声明 web client 的包全部入表，模块 id 无重复（entry 共 ${ids.length} 个）；真实渲染未验证`
  return {
    check: makeCheck('B3.clientModules', 'Client bundle 入表 / 重复 / id', status, summary, {
      evidence,
      suggestion: status === 'fail' ? '声明了 dsh.client 但未入表：检查对应插件行是否 active、client 导出是否有效（client-modules 可能报 compose 失败）。重复 id 会让后加载者覆盖前者。' : '',
      data: { entries: ids.length, release, expected: expectedWeb, nonWebExpected, missing, duplicates, idAnomalies: idAnomalies.slice(0, 30), manualChecklist: UI_MANUAL_CHECKLIST, note: '自动断言仅覆盖入表/重复/id；真实渲染与交互属于人工验收范围（见 manualChecklist）' },
    }),
    data: { expected: expectedWeb, entries: ids.length, missing, duplicates, idAnomalies: idAnomalies.slice(0, 30), manualChecklist: UI_MANUAL_CHECKLIST, ids },
  }
}

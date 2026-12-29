import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ALL_SCENARIO_IDS, SETTINGS_SCENARIOS, CHAT_LITE_SCENARIO, scenarioInfo, listScenarios } from '../lib/m2/scenarios.js'

test('M2 场景注册表: 7 个只读自动化场景（prompt-studio + 5 设置面板 + chat-lite）', () => {
  assert.deepEqual(ALL_SCENARIO_IDS, ['prompt-studio', 'engineering-team', 'cookie-whitelist', 'chat-export', 'resource-guard', 'expert-consult', 'chat-lite'])
  assert.equal(SETTINGS_SCENARIOS.length, 5)
  const ids = SETTINGS_SCENARIOS.map((s) => s.id)
  assert.deepEqual(ids, ['engineering-team', 'cookie-whitelist', 'chat-export', 'resource-guard', 'expert-consult'])
  for (const s of SETTINGS_SCENARIOS) {
    assert.ok(s.plugin && s.pluginVersion && s.navLabel && s.waitText && s.scenario)
    assert.equal(s.clip.x, 228); assert.equal(s.clip.y, 24); assert.equal(s.clip.width, 824); assert.equal(s.clip.height, 752)
    assert.ok(Array.isArray(s.needles) && s.needles.length >= 4)
    for (const n of s.needles) { assert.ok(n.id && n.label && Array.isArray(n.texts) && n.texts.length >= 2) }
    assert.ok(s.privacy && s.businessAssertion && s.dir.startsWith('auto-'))
    assert.ok(!/save|保存/i.test(s.steps ?? ''), 'scenario must not automate write buttons')
  }
  // 隐私：expert-consult 必须先滚动避开顶部系统提示词 textarea；其它面板不滚动
  assert.equal(SETTINGS_SCENARIOS.find((s) => s.id === 'expert-consult').postClickScroll, 650)
  for (const s of SETTINGS_SCENARIOS.filter((x) => x.id !== 'expert-consult')) assert.equal(s.postClickScroll, undefined)
  assert.equal(CHAT_LITE_SCENARIO.clip.width, 1000)
  assert.ok(CHAT_LITE_SCENARIO.needles.some((n) => n.texts.includes('闲聊会话')))
})

test('M2 scenarioInfo/listScenarios 元数据（plugin/version/dir/kind）', () => {
  const all = listScenarios()
  assert.equal(all.length, 7)
  assert.deepEqual(scenarioInfo('prompt-studio'), { id: 'prompt-studio', plugin: '@local/dsh-prompt-studio', pluginVersion: '0.1.1', dir: 'auto-prompt-studio', kind: 'custom' })
  const rg = scenarioInfo('resource-guard')
  assert.equal(rg.plugin, 'dsh-plugin-resource-guard'); assert.equal(rg.pluginVersion, '0.6.1'); assert.equal(rg.dir, 'auto-resource-guard'); assert.equal(rg.kind, 'settings-panel')
  assert.equal(scenarioInfo('chat-lite').kind, 'chat-lite')
  assert.equal(scenarioInfo('expert-consult').plugin, '@local/dsh-expert-consult')
  assert.equal(scenarioInfo('nonexistent'), null)
})

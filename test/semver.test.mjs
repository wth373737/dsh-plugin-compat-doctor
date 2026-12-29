import { test } from 'node:test'
import assert from 'node:assert/strict'
import { satisfies, validRange, parseVersion, compareVersions } from '../lib/semver.js'

test('semver: DSH 版本门使用 includePrerelease:true（与 dsh-app-boot 一致）', () => {
  const V = '0.3.0-rc.5'
  const opt = { includePrerelease: true }
  assert.equal(satisfies(V, '>=0.3.0-rc.5 <0.4.0-0', opt), true)
  assert.equal(satisfies(V, '>=0.1.0-rc.2 <0.4.0-0', opt), true) // dsh-cookie-cleaner@0.8.3
  assert.equal(satisfies(V, '>=0.2.2-rc.5', opt), true) // dsh-github-flow@0.9.0
  assert.equal(satisfies(V, '*', opt), true)
  // 0.2 线显式封顶的声明在 0.3.0-rc.5 上被拒
  assert.equal(satisfies(V, '^0.2.0-rc.1', opt), false)
  assert.equal(satisfies(V, '>=0.2.2-rc.5 <0.3.0-0', opt), false)
  // ^0.3.0 要求 >=0.3.0（rc 小于正式版）→ 拒
  assert.equal(satisfies(V, '^0.3.0', opt), false)
  assert.equal(satisfies(V, '^0.3.0-rc.5', opt), true)
  assert.equal(satisfies('0.4.0-rc.1', '>=0.3.0-rc.5 <0.4.0-0', opt), false)
  assert.equal(satisfies('0.4.0-rc.1', '^0.3.0-rc.5', opt), false)
})

test('semver: 默认（不含 prerelease）语义仍正确', () => {
  const V = '0.3.0-rc.5'
  assert.equal(satisfies(V, '>=0.1.0-rc.2 <0.4.0-0'), false)
  assert.equal(satisfies(V, '>=0.3.0-rc.5 <0.4.0-0'), true)
  assert.equal(satisfies('1.2.3', '^1.2.0'), true)
  assert.equal(satisfies('2.0.0', '^1.2.0'), false)
  assert.equal(satisfies('0.2.9', '^0.2.3'), true)
  assert.equal(satisfies('0.3.0', '^0.2.3'), false)
  assert.equal(satisfies('0.0.4', '^0.0.3'), false)
  assert.equal(satisfies('1.2.9', '~1.2.3'), true)
  assert.equal(satisfies('1.3.0', '~1.2.3'), false)
  assert.equal(satisfies('1.5.0', '1.x'), true)
  assert.equal(satisfies('2.0.0', '1.x'), false)
  assert.equal(satisfies('1.2.3', '1.0.0 - 1.2.3'), true)
  assert.equal(satisfies('1.2.4', '1.0.0 - 1.2.3'), false)
  assert.equal(satisfies('1.2.3', '>=1.0.0 <2.0.0 || >=3.0.0'), true)
  assert.equal(satisfies('2.5.0', '>=1.0.0 <2.0.0 || >=3.0.0'), false)
  assert.equal(satisfies('3.1.0', '>=1.0.0 <2.0.0 || >=3.0.0'), true)
})

test('semver: 非法 range / 版本判 false；validRange 与 compare 正常', () => {
  assert.equal(satisfies('0.3.0-rc.5', ''), false)
  assert.equal(satisfies('0.3.0-rc.5', 'workspace:*'), false)
  assert.equal(satisfies('0.3.0-rc.5', 'not-a-range'), false)
  assert.equal(satisfies('nope', '>=0.0.0'), false)
  assert.equal(validRange('>=0.3.0-rc.5 <0.4.0-0'), true)
  assert.equal(validRange('workspace:*'), false)
  assert.equal(parseVersion('v0.3.0-rc.5').prerelease.join('.'), 'rc.5')
  assert.ok(compareVersions('0.3.0-rc.5', '0.3.0') < 0)
  assert.ok(compareVersions('0.3.0-rc.5', '0.3.0-rc.4') > 0)
  assert.ok(compareVersions('0.3.0-rc.5', '0.3.0-0') > 0)
})

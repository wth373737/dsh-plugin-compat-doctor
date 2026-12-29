import { test } from 'node:test'
import assert from 'node:assert/strict'
import { evaluateDeclaration, checkDeclarations, sourceKind } from '../lib/checks/declarations.js'

const V = '0.3.0-rc.5'

test('declaration: engines.dsh 存在时只看它（prerelease 参与比较）', () => {
  const ok = evaluateDeclaration({ engines: { dsh: '>=0.3.0-rc.5 <0.4.0-0' } }, V)
  assert.equal(ok.verdict, 'accept')
  assert.equal(ok.declared, 'engines')
  const bad = evaluateDeclaration({ engines: { dsh: '>=0.2.2-rc.5 <0.3.0-0' } }, V)
  assert.equal(bad.verdict, 'reject')
  // engines 存在时 peer 被忽略
  const ignorePeer = evaluateDeclaration({ engines: { dsh: '>=0.3.0-rc.5 <0.4.0-0' }, peerDependencies: { '@deepseek-ai/dsh-x': '^0.2.0-rc.1' } }, V)
  assert.equal(ignorePeer.verdict, 'accept')
  const empty = evaluateDeclaration({ engines: { dsh: '' } }, V)
  assert.equal(empty.verdict, 'reject')
  const ws = evaluateDeclaration({ engines: { dsh: 'workspace:*' } }, V)
  assert.equal(ws.verdict, 'reject')
  const nonString = evaluateDeclaration({ engines: { dsh: 123 } }, V)
  assert.equal(nonString.verdict, 'reject')
  assert.equal(nonString.malformed, true)
})

test('declaration: 无 engines 时全部 @deepseek-ai/dsh* peer 必须接受；workspace 协议特例', () => {
  const peerOk = evaluateDeclaration({ peerDependencies: { '@deepseek-ai/dsh': '>=0.3.0-rc.4', '@deepseek-ai/dsh-client-ui-slots': '^0.3.0-rc.1', react: '^19' } }, V)
  assert.equal(peerOk.declared, 'peer')
  assert.equal(peerOk.verdict, 'accept')
  const peerBad = evaluateDeclaration({ peerDependencies: { '@deepseek-ai/dsh': '>=0.3.0-rc.4', '@deepseek-ai/dsh-client-locale': '<0.3.0-0' } }, V)
  assert.equal(peerBad.verdict, 'reject')
  const wsPeer = evaluateDeclaration({ peerDependencies: { '@deepseek-ai/dsh': 'workspace:^' } }, V)
  assert.equal(wsPeer.verdict, 'accept')
  const unrelatedPeer = evaluateDeclaration({ peerDependencies: { react: '^19' } }, V)
  assert.equal(unrelatedPeer.declared, 'none')
  assert.equal(unrelatedPeer.verdict, 'unconditional')
})

test('declaration fixture: 旧 engines 范围 / 无声明 / install-provided', () => {
  const installed = [
    { name: 'dsh-engineering-team', spec: 'link:I:/x', sourceKind: 'link', manifest: { name: 'dsh-engineering-team', version: '0.3.0', engines: { dsh: '>=0.3.0-rc.5 <0.4.0-0' } }, path: 'I:/x' },
    { name: 'dsh-old', spec: 'link:I:/old', sourceKind: 'link', manifest: { name: 'dsh-old', version: '0.2.0', engines: { dsh: '>=0.2.2-rc.5 <0.3.0-0' } }, path: 'I:/old' },
    { name: 'dsh-nogate', spec: 'link:I:/nogate', sourceKind: 'link', manifest: { name: 'dsh-nogate', version: '0.1.0' }, path: 'I:/nogate' },
    { name: '@deepseek-ai/dsh-base', spec: null, sourceKind: 'install-provided', manifest: { name: '@deepseek-ai/dsh-base', version: V }, path: 'asar' },
  ]
  const out = checkDeclarations({ installed, runtimeVersion: V })
  assert.equal(out.check.status, 'fail') // 有 reject 时整体 fail
  assert.deepEqual(out.rejects.map((d) => d.name), ['dsh-old'])
  assert.deepEqual(out.undeclared.map((d) => d.name), ['dsh-nogate']) // install-provided 不算告警
  assert.equal(out.installProvidedUndeclared.length, 1)

  // 去掉坏声明后 → warn（只因无门禁）
  const out2 = checkDeclarations({ installed: installed.filter((p) => p.name !== 'dsh-old'), runtimeVersion: V })
  assert.equal(out2.check.status, 'warn')
  assert.match(out2.check.summary, /1 个已安装 bundle 没有任何版本门禁/u)

  // 全部有声明且接受 → pass
  const out3 = checkDeclarations({ installed: installed.filter((p) => p.name === 'dsh-engineering-team'), runtimeVersion: V })
  assert.equal(out3.check.status, 'pass')
  assert.equal(out3.declarations[0].verifiedEvidence, null)
})

test('declaration: sourceKind 分类', () => {
  assert.equal(sourceKind('link:I:/x'), 'link')
  assert.equal(sourceKind('file:../x'), 'file')
  assert.equal(sourceKind('github:wth373737/dsh-plugin-mail-triage'), 'git')
  assert.equal(sourceKind('^0.8.3'), 'registry')
  assert.equal(sourceKind('0.4.36'), 'registry')
})

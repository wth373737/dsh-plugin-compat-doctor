// M3 codemod fixture（仅测试用；模拟 0.3 写法，不参与任何真实插件加载）
import { agentCarrier, parentAgentOptionsForDelegation } from '@deepseek-ai/dsh-agent'

export const inject = ['timer', 'other']

export function setup(ctx, listener, onReady, agent, parent) {
  // cordis-event-options: true/false 第三参数（确定可改）
  ctx.on('session/event', listener, true)
  ctx.on('session/event', listener, false)
  ctx.once('ready', onReady, true)
  // 动态布尔变量：不属于确定写法，应留给 manual/uncertain，不得改
  ctx.on('dynamic/event', listener, Boolean(agent))

  // cordis-associate-colon: 只改带引号的服务键，不改 ctx.remote.foo 属性访问
  const remote = ctx.get('remote.workspace')
  const auth = ctx.get('connection.authentication')
  ctx.provide('uiSession.sessionStatus', { ok: true })
  const keepPropertyAccess = ctx.remote.foo

  // cordis-std-timer: inject 'timer' / ctx.get('timer') / ctx.timer
  const t = ctx.get('timer')
  ctx.timer.setTimeout(() => {}, 10)
  const keepHelper = ctx.timeout(() => {}, 5)
  const label = 'timer'

  // 人工/高风险：不自动改
  const carrier = agentCarrier(agent)
  const parentOpts = parentAgentOptionsForDelegation(parent)
  const handle = ctx.agentLoop.create('id')

  return { remote, auth, keepPropertyAccess, t, keepHelper, label, carrier, parentOpts, handle }
}

import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { folderWorkspaceKey } from '../../../../../shared/workspace/identity/workspace-scope'
import type { StructuredAgentSessionHost } from '../../../../native-chat/agent-session-wire/host/structured-agent-session-host'
import { setStructuredAgentSessionHost } from '../../../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import type { RpcContext } from '../../core'
import { attachBotCliAuthToContext } from '../../server/bot-cli-auth-tokens'
import { assertAutomationMutationCaller } from './automation-caller-auth'

function context(runStatus: string): RpcContext {
  const bot = { id: 'bot-1', name: 'Ada', chatSessionId: 'home', folderWorkspaceId: 'bot-home' }
  const ctx = {
    caller: { kind: 'local-cli' },
    runtime: {
      bots: {
        enabled: () => true,
        list: () => [bot]
      },
      listAutomationRuns: () => [{ automationId: 'a1', chatSessionId: 'home', status: runStatus }]
    }
  } as unknown as RpcContext
  attachBotCliAuthToContext(ctx, { kind: 'session', sessionId: 'home' })
  return ctx
}

const create = (ctx: RpcContext, repeats: boolean): string | undefined =>
  assertAutomationMutationCaller(ctx, {
    action: 'create',
    hasBotTarget: true,
    targetBotId: 'bot-1',
    repeats
  })

describe('a scheduled run that would add a schedule', () => {
  beforeEach(() => {
    const location = { workspaceId: folderWorkspaceKey('bot-home') }
    setStructuredAgentSessionHost({
      deps: { store: { getConversation: () => ({ location }) } }
    } as unknown as StructuredAgentSessionHost)
  })
  afterEach(() => setStructuredAgentSessionHost(null))

  it('may not add a repeating one, or each run would add the next', () => {
    expect(() => create(context('dispatched'), true)).toThrow(/running a scheduled task now/)
  })

  it('may still wait once, and the owner\'s next message may set any', () => {
    expect(create(context('dispatched'), false)).toBe('home')
    expect(create(context('completed'), true)).toBe('home')
  })
})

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

describe('an ordinary code chat', () => {
  const chatContext = (existing: { bot?: { botId: string } } | null = null): RpcContext => {
    const ctx = {
      caller: { kind: 'local-cli' },
      runtime: {
        bots: {
          enabled: () => true,
          list: () => [{ id: 'bot-1', name: 'Ada', chatSessionId: 'home', folderWorkspaceId: 'bot-home' }]
        },
        showAutomation: () => existing,
        getExistingOrchestrationDb: () => null
      }
    } as unknown as RpcContext
    attachBotCliAuthToContext(ctx, { kind: 'workspace', sessionId: null })
    return ctx
  }
  beforeEach(() => {
    setStructuredAgentSessionHost({
      deps: {
        store: {
          listConversations: () => [],
          getConversation: (id: string) =>
            id === 'code-chat'
              ? { location: { workspaceId: 'repo-1::main' } }
              : id === 'home'
                ? { location: { workspaceId: folderWorkspaceKey('bot-home') } }
                : undefined
        }
      }
    } as unknown as StructuredAgentSessionHost)
  })
  afterEach(() => setStructuredAgentSessionHost(null))

  it('keeps scheduled tasks of its own', () => {
    const own = { callerSessionId: 'code-chat' }
    expect(assertAutomationMutationCaller(chatContext(), { action: 'create', ...own })).toBe('code-chat')
    expect(
      assertAutomationMutationCaller(chatContext({}), { action: 'update', automationId: 'a1', ...own })
    ).toBe('code-chat')
  })

  it('cannot touch those of an employee, nor speak as one or as nobody', () => {
    const own = { callerSessionId: 'code-chat' }
    const employees = { bot: { botId: 'bot-1' } }
    expect(() =>
      assertAutomationMutationCaller(chatContext(), { action: 'create', hasBotTarget: true, targetBotId: 'bot-1', ...own })
    ).toThrow(/of an employee/)
    for (const action of ['update', 'delete', 'runNow', 'cancelRun'] as const) {
      expect(() =>
        assertAutomationMutationCaller(chatContext(employees), { action, automationId: 'a1', ...own })
      ).toThrow(/of an employee/)
    }
    for (const callerSessionId of [undefined, '', 'home', 'unknown-chat']) {
      expect(() =>
        assertAutomationMutationCaller(chatContext(), { action: 'create', callerSessionId })
      ).toThrow(/Only the owner/)
    }
  })
})

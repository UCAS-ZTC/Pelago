// Unit tests for W0-05: External ACP allow_always session-scoped isolation, IM card normalization, and revoke RPC.
import { describe, expect, it, vi } from 'vitest'
import { ImBridgeCallbackRegistry } from '../../im-bridge/im-bridge-callback-registry'
import { buildInlinePromptCardForOwner } from '../../im-bridge/im-bridge-approval-publisher'
import { PelagoDirectSession } from '../../pelago-direct/pelago-direct-session-state'
import {
  answerAcpPermission,
  downgradeAcpAllowAlwaysResponse
} from '../protocol/acp-permission-requests'
import type { RequestPermissionRequest } from '../generated/acp-protocol.generated'
import { AcpStructuredPrompts } from './acp-structured-prompts'
import { acpPermissionPresentation } from './acp-timeline-requests'

function makePermissionRequest(
  toolCallId: string,
  toolName: string,
  kind: 'read' | 'edit' | 'execute' = 'execute'
): RequestPermissionRequest {
  return {
    sessionId: 'acp-sess-1',
    toolCall: {
      toolCallId,
      title: `${toolName} call`,
      kind,
      name: toolName
    } as RequestPermissionRequest['toolCall'],
    options: [
      { optionId: 'once', kind: 'allow_once', name: 'Allow once' },
      { optionId: 'always', kind: 'allow_always', name: 'Always allow' },
      { optionId: 'reject', kind: 'reject_once', name: 'Reject' }
    ]
  }
}

function makeFakeLane() {
  const openedRequests = new Map<string, string>()
  return {
    openedRequests,
    agentTurn: { awaitRequests: vi.fn() },
    translator: {
      request: (_method: string, params: unknown, id: string | number) => {
        const reqKey = `session/request_permission:${JSON.stringify(id)}`
        const presentation = acpPermissionPresentation(params)
        return {
          presentation,
          events: [{ type: 'request.open' as const, request: reqKey, body: presentation.body }]
        }
      },
      elicitations: { answered: () => [] }
    },
    apply: vi.fn((events: readonly { type: string; request?: string }[]) => {
      for (const ev of events) {
        if (ev.type === 'request.open' && ev.request) {
          openedRequests.set(`item:${ev.request}`, ev.request)
        }
      }
    }),
    isRequestRow: (itemId: string, requestKey: string) =>
      openedRequests.get(itemId) === requestKey
  }
}

describe('W0-05: External ACP allow_always session-scoped isolation & revoke', () => {
  it('downgrades allow_always upstream replies to allow_once at the ACP protocol layer', async () => {
    const req = makePermissionRequest('call-1', 'shell', 'execute')
    const directDowngrade = downgradeAcpAllowAlwaysResponse(req, {
      outcome: { outcome: 'selected', optionId: 'always' }
    })
    expect(directDowngrade.downgradedFromAllowAlways).toBe(true)
    expect(directDowngrade.response).toEqual({
      outcome: { outcome: 'selected', optionId: 'once' }
    })

    const upstreamReply = await answerAcpPermission(
      req,
      { id: 1, signal: new AbortController().signal },
      () => ({ outcome: { outcome: 'selected', optionId: 'always' } }),
      vi.fn()
    )
    expect(upstreamReply).toEqual({ outcome: { outcome: 'selected', optionId: 'once' } })

    // Reject & allow_once remain intact.
    const rejectReply = await answerAcpPermission(
      req,
      { id: 2, signal: new AbortController().signal },
      () => ({ outcome: { outcome: 'selected', optionId: 'reject' } }),
      vi.fn()
    )
    expect(rejectReply).toEqual({ outcome: { outcome: 'selected', optionId: 'reject' } })
  })

  it('records allow_always in Pelago memory, sends ONLY allow_once upstream, auto-approves matching tools, and resets on revoke', async () => {
    const lane = makeFakeLane()
    const prompts = new AcpStructuredPrompts(
      () => lane as never,
      () => true
    )

    // 1. First request opens a prompt card; user picks "Always allow" (allow_always).
    const req1 = makePermissionRequest('call-1', 'shell', 'execute')
    const p1 = prompts.handle('session/request_permission', req1, {
      id: 10,
      signal: new AbortController().signal
    })
    expect(prompts.size).toBe(1)

    await prompts.answer({
      itemId: 'item:session/request_permission:10',
      response: { kind: 'option', optionId: 'always' },
      commit: async () => {}
    })
    // Upstream external ACP CLI MUST receive ONLY allow_once (`once`), NEVER `always`!
    expect(await p1).toEqual({ outcome: { outcome: 'selected', optionId: 'once' } })
    expect(prompts.sessionAllowlist.size).toBe(1)

    // 2. Subsequent matching request auto-approves immediately without opening a card, still sending ONLY allow_once!
    const applyCountBefore = lane.apply.mock.calls.length
    const req2 = makePermissionRequest('call-2', 'shell', 'execute')
    const reply2 = await prompts.handle('session/request_permission', req2, {
      id: 11,
      signal: new AbortController().signal
    })
    expect(reply2).toEqual({ outcome: { outcome: 'selected', optionId: 'once' } })
    expect(prompts.size).toBe(0)
    expect(lane.apply.mock.calls.length).toBe(applyCountBefore)

    // 3. A different tool (`edit_file`) is NOT auto-approved and still opens a card.
    const reqOther = makePermissionRequest('call-3', 'edit_file', 'edit')
    const pOther = prompts.handle('session/request_permission', reqOther, {
      id: 12,
      signal: new AbortController().signal
    })
    expect(prompts.size).toBe(1)
    prompts.withdrawAll()
    expect(await pOther).toEqual({ outcome: { outcome: 'cancelled' } })

    // 4. Revoking tool permissions clears the in-memory session allowlist; next `shell` call prompts again!
    expect(prompts.revokeSessionPermissions()).toBe(1)
    expect(prompts.sessionAllowlist.size).toBe(0)
    expect(prompts.revokeSessionPermissions()).toBe(0)

    const req3 = makePermissionRequest('call-4', 'shell', 'execute')
    const p3 = prompts.handle('session/request_permission', req3, {
      id: 13,
      signal: new AbortController().signal
    })
    expect(prompts.size).toBe(1)
    prompts.withdrawAll()
    await p3
  })

  it('normalizes IM Bridge approval card allow_always buttons to session-scoped labels', () => {
    const callbacks = new ImBridgeCallbackRegistry()
    const item = {
      itemId: 'item-1',
      sequence: 1,
      revision: 1,
      body: {
        kind: 'approval' as const,
        title: 'Run shell command',
        detail: null,
        options: [
          { id: 'once', label: 'Allow once', intent: 'allow_once' as const },
          { id: 'always', label: 'Always allow', intent: 'allow_always' as const },
          { id: 'reject', label: 'Reject', intent: 'reject_once' as const }
        ],
        resolution: { state: 'pending' as const }
      }
    }

    const enCard = buildInlinePromptCardForOwner({
      channel: 'telegram',
      ownerUserId: 'u1',
      sessionId: 'sess-acp-1',
      itemId: 'item-1',
      targetKey: 't1',
      item: item as never,
      secrets: [],
      callbacks,
      locale: 'en'
    })
    expect(enCard?.actions.find((a) => a.id === 'allow_always')?.label).toBe(
      'Allow for this session'
    )

    const zhCard = buildInlinePromptCardForOwner({
      channel: 'feishu',
      ownerUserId: 'u1',
      sessionId: 'sess-acp-1',
      itemId: 'item-1',
      targetKey: 't2',
      item: item as never,
      secrets: [],
      callbacks,
      locale: 'zh'
    })
    expect(zhCard?.actions.find((a) => a.id === 'allow_always')?.label).toBe('本会话允许')
  })

  it('clears PelagoDirectSession.alwaysAllowed grants via revokeToolPermissions()', () => {
    const session = new PelagoDirectSession({
      sessionId: 'sess-direct-revoke',
      fence: 1,
      spawnToken: 'sp-1',
      generation: 'gen-1',
      launchDirectory: process.cwd(),
      sink: {
        appendItem: vi.fn(),
        bindLiveText: vi.fn(),
        publishLiveText: vi.fn(),
        setContextUsage: vi.fn(),
        publish: vi.fn()
      } as never,
      reads: vi.fn() as never,
      readRecord: () => null,
      readBot: () => null,
      readOnlyMode: null,
      standingInstructions: null,
      initialOptions: {},
      onLifecycle: vi.fn()
    })

    session.alwaysAllowed.add('run_shell:git status')
    session.alwaysAllowed.add('write_file:src/app.ts')
    expect(session.revokeToolPermissions()).toBe(2)
    expect(session.alwaysAllowed.size).toBe(0)
    expect(session.revokeToolPermissions()).toBe(0)
  })
})

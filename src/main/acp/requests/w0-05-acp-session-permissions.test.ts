// Unit tests for W0-05: External ACP allow_always session-scoped isolation, strict key scoping, fail-closed downgrades, IM card normalization, and revoke RPC.
import { describe, expect, it, vi } from 'vitest'
import { ImBridgeCallbackRegistry } from '../../im-bridge/im-bridge-callback-registry'
import { buildInlinePromptCardForOwner } from '../../im-bridge/im-bridge-approval-publisher'
import { PelagoDirectSession } from '../../pelago-direct/pelago-direct-session-state'
import {
  answerAcpPermission,
  downgradeAcpAllowAlwaysResponse
} from '../protocol/acp-permission-requests'
import type { RequestPermissionRequest } from '../generated/acp-protocol.generated'
import { deriveAcpPermissionGrantKey } from './acp-session-permission-allowlist'
import { AcpStructuredPrompts } from './acp-structured-prompts'
import { acpPermissionPresentation } from './acp-timeline-requests'

function makePermissionRequest(
  toolCallId: string,
  toolCallOverrides: Record<string, unknown>,
  options: RequestPermissionRequest['options'] = [
    { optionId: 'once', kind: 'allow_once', name: 'Allow once' },
    { optionId: 'always', kind: 'allow_always', name: 'Always allow' },
    { optionId: 'reject', kind: 'reject_once', name: 'Reject' }
  ]
): RequestPermissionRequest {
  return {
    sessionId: 'acp-sess-1',
    toolCall: {
      toolCallId,
      ...toolCallOverrides
    } as RequestPermissionRequest['toolCall'],
    options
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

describe('W0-05: Strict ACP permission grant key derivation (fail-closed)', () => {
  it('never collapses shell/execute/destructive/generic/empty payloads to broad grant keys', () => {
    // Bare shell without command/rawInput -> null
    expect(
      deriveAcpPermissionGrantKey(makePermissionRequest('c1', { name: 'shell', kind: 'execute' }))
    ).toBeNull()
    // Standard ACP ToolCallUpdate with only kind -> null
    expect(deriveAcpPermissionGrantKey(makePermissionRequest('c2', { kind: 'execute' }))).toBeNull()
    expect(deriveAcpPermissionGrantKey(makePermissionRequest('c3', { kind: 'other' }))).toBeNull()
    expect(deriveAcpPermissionGrantKey(makePermissionRequest('c4', { title: 'Run something' }))).toBeNull()
    expect(deriveAcpPermissionGrantKey(makePermissionRequest('c5', {}))).toBeNull()
    expect(
      deriveAcpPermissionGrantKey(
        makePermissionRequest('c6', { name: 'custom_mcp', kind: 'other', rawInput: {} })
      )
    ).toBeNull()

    // Destructive shell commands & delete tools -> ALWAYS null (never cached!)
    expect(
      deriveAcpPermissionGrantKey(
        makePermissionRequest('c7', {
          name: 'shell',
          kind: 'execute',
          rawInput: { command: 'rm -rf /tmp/x', cwd: '/tmp/proj' }
        })
      )
    ).toBeNull()
    expect(
      deriveAcpPermissionGrantKey(
        makePermissionRequest('c8', {
          name: 'delete_file',
          kind: 'delete',
          rawInput: { path: '/tmp/proj/a.txt' }
        })
      )
    ).toBeNull()

    // Complex shell operators / chaining / redirection / subshells -> ALWAYS null!
    for (const cmd of [
      'printf hello; rm -rf /tmp/x',
      'printf hello && id',
      'printf hello || whoami',
      'printf hello | cat',
      'printf hello > /tmp/out',
      'printf hello < /etc/passwd',
      'printf $(whoami)',
      'printf `whoami`',
      'printf hello\nrm -rf /tmp/x',
      'FOO=1 printf hello',
      'bash -c "printf hello"'
    ]) {
      expect(
        deriveAcpPermissionGrantKey(
          makePermissionRequest('c-op', {
            name: 'shell',
            kind: 'execute',
            rawInput: { command: cmd, cwd: '/tmp/proj' }
          })
        ),
        `expected null for unsafe command: ${cmd}`
      ).toBeNull()
    }
  })

  it('scopes simple shell, read, edit, search, and fetch keys strictly to exact command/target/cwd', () => {
    const printfA = deriveAcpPermissionGrantKey(
      makePermissionRequest('c1', {
        name: 'shell',
        kind: 'execute',
        rawInput: { command: 'printf hello', cwd: '/tmp/proj-a' }
      })
    )
    const printfASame = deriveAcpPermissionGrantKey(
      makePermissionRequest('c2', {
        name: 'shell',
        kind: 'execute',
        rawInput: { command: '  printf hello  ', cwd: '/tmp/proj-a/' }
      })
    )
    const printfB = deriveAcpPermissionGrantKey(
      makePermissionRequest('c3', {
        name: 'shell',
        kind: 'execute',
        rawInput: { command: 'printf hello', cwd: '/tmp/proj-b' }
      })
    )
    const printfWorld = deriveAcpPermissionGrantKey(
      makePermissionRequest('c4', {
        name: 'shell',
        kind: 'execute',
        rawInput: { command: 'printf world', cwd: '/tmp/proj-a' }
      })
    )
    expect(printfA).not.toBeNull()
    expect(printfA).not.toBe('acp:tool:shell:execute')
    expect(printfA).toBe(printfASame)
    expect(printfA).not.toBe(printfB)
    expect(printfA).not.toBe(printfWorld)

    // Read / edit tools require concrete paths and never cross-match different files.
    expect(
      deriveAcpPermissionGrantKey(makePermissionRequest('r0', { name: 'read_file', kind: 'read' }))
    ).toBeNull()
    const readA = deriveAcpPermissionGrantKey(
      makePermissionRequest('r1', {
        name: 'read_file',
        kind: 'read',
        rawInput: { path: '/tmp/proj/a.ts' }
      })
    )
    const readB = deriveAcpPermissionGrantKey(
      makePermissionRequest('r2', {
        name: 'read_file',
        kind: 'read',
        rawInput: { path: '/etc/passwd' }
      })
    )
    expect(readA).not.toBeNull()
    expect(readA).not.toBe(readB)

    const editA = deriveAcpPermissionGrantKey(
      makePermissionRequest('e1', {
        name: 'edit_file',
        kind: 'edit',
        locations: [{ path: '/tmp/proj/a.ts' }]
      })
    )
    const editB = deriveAcpPermissionGrantKey(
      makePermissionRequest('e2', {
        name: 'edit_file',
        kind: 'edit',
        locations: [{ path: '/tmp/proj/b.ts' }]
      })
    )
    expect(editA).not.toBeNull()
    expect(editA).not.toBe(editB)
  })
})

describe('W0-05: External ACP allow_always session-scoped isolation & revoke', () => {
  it('downgrades allow_always upstream replies to allow_once and fails closed (cancelled) when allow_once is absent', async () => {
    const req = makePermissionRequest('call-1', {
      name: 'shell',
      kind: 'execute',
      rawInput: { command: 'printf hello', cwd: '/tmp/proj-a' }
    })
    const directDowngrade = downgradeAcpAllowAlwaysResponse(req, {
      outcome: { outcome: 'selected', optionId: 'always' }
    })
    expect(directDowngrade.downgradedFromAllowAlways).toBe(true)
    expect(directDowngrade.blockedAllowAlways).toBe(false)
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

    // P1-2 regression: when request.options omits allow_once, NEVER leak allow_always upstream — fail closed!
    const noAllowOnceReq = makePermissionRequest(
      'call-no-once',
      { name: 'shell', kind: 'execute', rawInput: { command: 'printf hello', cwd: '/tmp/proj-a' } },
      [
        { optionId: 'always', kind: 'allow_always', name: 'Always allow' },
        { optionId: 'reject', kind: 'reject_once', name: 'Reject' }
      ]
    )
    const blockedDirect = downgradeAcpAllowAlwaysResponse(noAllowOnceReq, {
      outcome: { outcome: 'selected', optionId: 'always' }
    })
    expect(blockedDirect).toEqual({
      response: { outcome: { outcome: 'cancelled' } },
      downgradedFromAllowAlways: false,
      blockedAllowAlways: true
    })

    const diagnose = vi.fn()
    const blockedReply = await answerAcpPermission(
      noAllowOnceReq,
      { id: 3, signal: new AbortController().signal },
      () => ({ outcome: { outcome: 'selected', optionId: 'always' } }),
      diagnose
    )
    expect(blockedReply).toEqual({ outcome: { outcome: 'cancelled' } })
    expect(diagnose).toHaveBeenCalled()

    // Reject & allow_once remain intact.
    const rejectReply = await answerAcpPermission(
      req,
      { id: 2, signal: new AbortController().signal },
      () => ({ outcome: { outcome: 'selected', optionId: 'reject' } }),
      vi.fn()
    )
    expect(rejectReply).toEqual({ outcome: { outcome: 'selected', optionId: 'reject' } })
  })

  it('proves approving "printf hello" NEVER auto-approves "rm -rf /tmp/x" or other commands, and resets on revoke', async () => {
    const lane = makeFakeLane()
    const prompts = new AcpStructuredPrompts(
      () => lane as never,
      () => true
    )

    // 1. User approves "printf hello" in /tmp/proj-a with allow_always.
    const req1 = makePermissionRequest('call-1', {
      name: 'shell',
      kind: 'execute',
      title: 'printf hello',
      rawInput: { command: 'printf hello', cwd: '/tmp/proj-a' }
    })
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

    // 2. Identical "printf hello" in /tmp/proj-a auto-approves cleanly via allow_once.
    const applyCountBefore = lane.apply.mock.calls.length
    const req2 = makePermissionRequest('call-2', {
      name: 'shell',
      kind: 'execute',
      title: 'printf hello',
      rawInput: { command: 'printf hello', cwd: '/tmp/proj-a' }
    })
    const reply2 = await prompts.handle('session/request_permission', req2, {
      id: 11,
      signal: new AbortController().signal
    })
    expect(reply2).toEqual({ outcome: { outcome: 'selected', optionId: 'once' } })
    expect(prompts.size).toBe(0)
    expect(lane.apply.mock.calls.length).toBe(applyCountBefore)

    // 3. Destructive "rm -rf /tmp/x" MUST NOT auto-approve and MUST open a prompt card!
    const reqRm = makePermissionRequest('call-rm', {
      name: 'shell',
      kind: 'execute',
      title: 'rm -rf /tmp/x',
      rawInput: { command: 'rm -rf /tmp/x', cwd: '/tmp/proj-a' }
    })
    const pRm = prompts.handle('session/request_permission', reqRm, {
      id: 12,
      signal: new AbortController().signal
    })
    expect(prompts.size).toBe(1)
    // Even if user clicks allow_always on rm -rf, upstream gets allow_once and it is NOT cached!
    await prompts.answer({
      itemId: 'item:session/request_permission:12',
      response: { kind: 'option', optionId: 'always' },
      commit: async () => {}
    })
    expect(await pRm).toEqual({ outcome: { outcome: 'selected', optionId: 'once' } })
    expect(prompts.sessionAllowlist.size).toBe(1) // rm -rf was NOT added!

    // 4. Different benign command ("printf world") MUST NOT auto-approve!
    const reqOtherCmd = makePermissionRequest('call-other-cmd', {
      name: 'shell',
      kind: 'execute',
      rawInput: { command: 'printf world', cwd: '/tmp/proj-a' }
    })
    const pOtherCmd = prompts.handle('session/request_permission', reqOtherCmd, {
      id: 13,
      signal: new AbortController().signal
    })
    expect(prompts.size).toBe(1)
    prompts.withdrawAll()
    expect(await pOtherCmd).toEqual({ outcome: { outcome: 'cancelled' } })

    // 5. Generic/empty payload is NEVER cached even when user selects allow_always.
    const reqGeneric = makePermissionRequest('call-generic', { kind: 'other', title: 'Unknown' })
    const pGeneric = prompts.handle('session/request_permission', reqGeneric, {
      id: 14,
      signal: new AbortController().signal
    })
    await prompts.answer({
      itemId: 'item:session/request_permission:14',
      response: { kind: 'option', optionId: 'always' },
      commit: async () => {}
    })
    expect(await pGeneric).toEqual({ outcome: { outcome: 'selected', optionId: 'once' } })
    expect(prompts.sessionAllowlist.size).toBe(1)

    // 6. Request without allow_once option fails closed (cancelled) and does NOT cache.
    const reqNoOnce = makePermissionRequest(
      'call-no-once',
      { name: 'read_file', kind: 'read', rawInput: { path: '/tmp/a.txt' } },
      [
        { optionId: 'always', kind: 'allow_always', name: 'Always allow' },
        { optionId: 'reject', kind: 'reject_once', name: 'Reject' }
      ]
    )
    const pNoOnce = prompts.handle('session/request_permission', reqNoOnce, {
      id: 15,
      signal: new AbortController().signal
    })
    await prompts.answer({
      itemId: 'item:session/request_permission:15',
      response: { kind: 'option', optionId: 'always' },
      commit: async () => {}
    })
    expect(await pNoOnce).toEqual({ outcome: { outcome: 'cancelled' } })
    expect(prompts.sessionAllowlist.size).toBe(1)

    // 7. Revoking tool permissions clears the in-memory session allowlist; next "printf hello" prompts again!
    expect(prompts.revokeSessionPermissions()).toBe(1)
    expect(prompts.sessionAllowlist.size).toBe(0)
    expect(prompts.revokeSessionPermissions()).toBe(0)

    const req3 = makePermissionRequest('call-4', {
      name: 'shell',
      kind: 'execute',
      rawInput: { command: 'printf hello', cwd: '/tmp/proj-a' }
    })
    const p3 = prompts.handle('session/request_permission', req3, {
      id: 16,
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

// Invariant tests for IM Bridge dual-approval sync, callback security, notify_im, & RPC owner gates.
import { describe, expect, it, vi } from 'vitest'
import { structuredAgentSessionPayloadFingerprint } from '../../shared/agent-session/lifecycle/operations/structured-agent-session-mutation'
import type { AgentJournalRenderItem } from '../../shared/agent-session/journal/agent-session-journal-types'
import {
  defaultImBridgeConfigFile,
  type ImBridgeChannelId,
  type ImBridgeConfigFile
} from '../../shared/im-bridge/im-bridge-schemas'
import type { PelagoGovernanceProposalRecord } from '../../shared/ztc-bots/pelago-governance-contract'
import type {
  ZtcEventEnvelope,
  ZtcEventRoute,
  ZtcEventRule
} from '../../shared/ztc-events/ztc-event-types'
import { routesStayWithinBotIds } from '../bots/pelago-org/pelago-governance-route-scope'
import type { PelagoProposalLifecycleEvent } from '../bots/pelago-org/pelago-org-host'
import { executeZtcEventRoute } from '../bots/ztc-events/ztc-event-route-runner'
import { ImBridgeApprovalSync, type ImApprovalSyncHost } from './im-bridge-approval-sync'
import { ImBridgeCallbackRegistry } from './im-bridge-callback-registry'
import { ImBridgeEventPush } from './im-bridge-event-push'
import {
  extractSingleChoiceQuestion,
  pickInlineApprovalOptions,
  renderTelegramApprovalMessage,
  type ImRenderedCardPayload
} from './im-bridge-prompt-cards'

function makePairedConfig(
  overrides?: Partial<{
    feishuGovernance: boolean
    telegramGovernance: boolean
    feishuFailFast: boolean
  }>
): ImBridgeConfigFile {
  const base = defaultImBridgeConfigFile()
  base.feishu.enabled = true
  base.feishu.appId = 'cli_test'
  base.feishu.pairedOwner = {
    ownerUserId: 'ou_owner',
    dmChatId: 'oc_dm_owner',
    pairedAt: 1000
  }
  base.feishu.pushSubscriptions.governanceApprovals = overrides?.feishuGovernance ?? true
  base.feishu.pushSubscriptions.failFastAlerts = overrides?.feishuFailFast ?? true
  base.telegram.enabled = true
  base.telegram.pairedOwner = {
    ownerUserId: '777',
    dmChatId: '777',
    pairedAt: 1000
  }
  base.telegram.pushSubscriptions.governanceApprovals = overrides?.telegramGovernance ?? true
  return base
}

function makeProposal(id = 'prop-12345678'): PelagoGovernanceProposalRecord {
  return {
    proposalId: id,
    action: 'bot.configure',
    actorBotId: 'bot-chief',
    actorBotName: 'Chief Bot',
    authorizedByBotId: null,
    delegationId: null,
    targetId: 'bot-dev',
    summary: 'Upgrade worker model',
    reason: 'Needs larger context',
    payloadJson: JSON.stringify({ botId: 'bot-dev' }),
    status: 'pending',
    createdAt: 1000,
    decidedAt: null,
    decisionNote: null
  }
}

describe('ImBridgeCallbackRegistry security & single-use invariants', () => {
  it('mints <= 64 byte CSPRNG tokens, enforces owner+channel, invalidates siblings & channel on revoke', () => {
    let now = 10_000
    const reg = new ImBridgeCallbackRegistry({ now: () => now })
    const tApprove = reg.issue('telegram', '777', {
      targetKind: 'governance',
      targetKey: 'gov:p1',
      proposalId: 'p1',
      decision: 'approved'
    })
    const tReject = reg.issue('telegram', '777', {
      targetKind: 'governance',
      targetKey: 'gov:p1',
      proposalId: 'p1',
      decision: 'rejected'
    })
    const tFeishu = reg.issue('feishu', 'ou_owner', {
      targetKind: 'governance',
      targetKey: 'gov:p2',
      proposalId: 'p2',
      decision: 'approved'
    })

    expect(Buffer.byteLength(tApprove, 'utf8')).toBeLessThanOrEqual(64)
    expect(tApprove).not.toBe(tReject)

    // Wrong sender or wrong channel fails WITHOUT consuming the token.
    expect(reg.consume(tApprove, 'telegram', '999')).toEqual({ ok: false, reason: 'unauthorized' })
    expect(reg.consume(tApprove, 'feishu', '777')).toEqual({ ok: false, reason: 'unauthorized' })

    // Right owner consumes tApprove AND invalidates sibling tReject.
    const ok = reg.consume(tApprove, 'telegram', '777')
    expect(ok.ok).toBe(true)
    expect(reg.consume(tReject, 'telegram', '777')).toEqual({ ok: false, reason: 'unknown' })

    // Unpairing feishu revokes all feishu tokens immediately.
    reg.invalidateChannel('feishu')
    expect(reg.consume(tFeishu, 'feishu', 'ou_owner')).toEqual({ ok: false, reason: 'unknown' })

    // TTL expiration works strictly.
    const tExp = reg.issue(
      'telegram',
      '777',
      {
        targetKind: 'governance',
        targetKey: 'gov:p3',
        proposalId: 'p3',
        decision: 'approved'
      },
      5000
    )
    now += 5000
    expect(reg.consume(tExp, 'telegram', '777')).toEqual({ ok: false, reason: 'expired' })
  })
})

describe('ImBridgeApprovalSync bidirectional governance & inline prompt sync', () => {
  it('syncs governance proposals to both channels, blocks unpaired/wrong-chat taps, and updates cards on decision', async () => {
    let config = makePairedConfig()
    let proposalListener: ((ev: PelagoProposalLifecycleEvent) => void) | null = null
    const sent: { channel: ImBridgeChannelId; dmChatId: string; card: ImRenderedCardPayload }[] = []
    const updated: {
      channel: ImBridgeChannelId
      messageId: string
      card: ImRenderedCardPayload
    }[] = []
    const decideProposal = vi.fn(async () => ({
      ok: true as const,
      proposal: { ...makeProposal(), status: 'approved' as const, decidedAt: 2000 },
      audit: null
    }))

    const sync = new ImBridgeApprovalSync({
      readConfig: async () => config,
      onProposalEvent: (fn) => {
        proposalListener = fn
        return () => {
          proposalListener = null
        }
      },
      decideProposal,
      listPendingProposals: async () => [makeProposal()],
      botNameForSession: () => 'DevBot',
      getHost: () => null,
      onHostChanged: () => () => undefined,
      sendApprovalCard: async (input) => {
        sent.push(input)
        return `${input.channel}-msg-${sent.length}`
      },
      updateApprovalCard: async (input) => {
        updated.push({ channel: input.channel, messageId: input.messageId, card: input.card })
      },
      collectSecrets: async () => ['sk-secret-vault-999']
    })
    sync.start()

    await sync.pushGovernanceProposal(makeProposal())
    expect(sent).toHaveLength(2)
    const tgRendered = renderTelegramApprovalMessage(sent[1]!.card)
    expect(tgRendered.buttons[0]).toHaveLength(2)

    const approveToken = sent[0]!.card.actions[0]!.token

    // Missing chatId, wrong chatId, or unauthorized user is rejected fail-closed before consuming token.
    const noChat = await sync.handleCallbackTap({
      channel: 'feishu',
      senderUserId: 'ou_owner',
      token: approveToken
    })
    expect(noChat.ok).toBe(false)
    const badChat = await sync.handleCallbackTap({
      channel: 'feishu',
      senderUserId: 'ou_owner',
      chatId: 'oc_group_intruder',
      token: approveToken
    })
    expect(badChat.ok).toBe(false)
    expect(decideProposal).not.toHaveBeenCalled()

    // Owner tap approves proposal, returns updatedCard immediately for Feishu ACK, and patches Telegram cross-channel.
    const tap = await sync.handleCallbackTap({
      channel: 'feishu',
      senderUserId: 'ou_owner',
      chatId: 'oc_dm_owner',
      messageId: 'feishu-msg-1',
      token: approveToken
    })
    expect(tap.ok).toBe(true)
    expect(tap.updatedCard?.template).toBe('grey')
    expect(tap.updatedCard?.actions).toHaveLength(0)
    expect(decideProposal).toHaveBeenCalledOnce()
    await vi.waitFor(() => expect(updated).toHaveLength(1))
    expect(updated[0]!.channel).toBe('telegram')
    expect(updated[0]!.card.template).toBe('grey')
    expect(updated[0]!.card.actions).toHaveLength(0)

    // Revoked owner cannot execute a previously issued card token.
    await sync.pushGovernanceProposal(makeProposal('prop-after-revoke'))
    const secondToken = sent[2]!.card.actions[0]!.token
    config = { ...config, feishu: { ...config.feishu, pairedOwner: null } }
    const afterRevoke = await sync.handleCallbackTap({
      channel: 'feishu',
      senderUserId: 'ou_owner',
      chatId: 'oc_dm_owner',
      token: secondToken
    })
    expect(afterRevoke.ok).toBe(false)
    expect(proposalListener).not.toBeNull()
    sync.dispose()
  })

  it('prefers reject_once over cancel, scrubs secrets, uses CAS expectedRevision, and syncs Desktop-first resolution', async () => {
    const config = makePairedConfig()
    const approvalItem: AgentJournalRenderItem = {
      itemId: 'item-edit-1',
      revision: 7,
      sequence: 1,
      observedAt: 1000,
      turnScope: { kind: 'turn', turnItemId: 'turn-1' },
      body: {
        kind: 'approval',
        title: 'Edit config',
        displayName: 'edit_file',
        toolName: 'edit_file',
        detail: 'API_KEY=sk-top-secret-token-42',
        options: [
          { id: 'opt_allow', label: 'Allow once', intent: 'allow_once' },
          { id: 'opt_reject', label: 'Reject once', intent: 'reject_once' }
        ],
        resolution: { state: 'pending', selectedOptionId: null, resolvedBy: null, resolvedAt: null }
      }
    }

    const picked = pickInlineApprovalOptions(
      approvalItem.body.kind === 'approval' ? approvalItem.body.options : []
    )
    expect(picked.denyOption?.id).toBe('opt_reject')

    let onStateCb: ((state: { sessionId: string; pendingPromptIds: string[] }) => void) | undefined
    let emitCb:
      | ((ev: { type: 'prompt'; prompt: { sessionId: string; promptId: string } }) => void)
      | undefined
    const respondToPromptCalls: unknown[] = []
    const cancelCalls: unknown[] = []
    const respondToPrompt: ImApprovalSyncHost['respondToPrompt'] = async (caller, params) => {
      respondToPromptCalls.push([caller, params])
      return {
        ok: true,
        replayed: false,
        fence: 3,
        cursor: { epoch: 'ep-1', sequence: 1 },
        value: {
          itemId: params.itemId,
          revision: 8,
          resolution: {
            state: 'resolved',
            selectedOptionId: 'opt_reject',
            resolvedBy: 'user',
            resolvedAt: 2000
          }
        }
      }
    }
    const cancel: ImApprovalSyncHost['cancel'] = async (caller, params) => {
      cancelCalls.push([caller, params])
      return {
        ok: true,
        replayed: false,
        fence: 3,
        cursor: { epoch: 'ep-1', sequence: 1 },
        value: { cancelled: true }
      }
    }

    const scope = {
      executionHostId: 'local' as const,
      wslDistro: null,
      workspaceId: 'ws-1',
      workspaceKind: 'folder' as const
    }
    const approvalItem2: AgentJournalRenderItem = { ...approvalItem, itemId: 'item-edit-2' }
    const promptById = new Map<string, AgentJournalRenderItem>([
      ['item-edit-1', approvalItem],
      ['item-edit-2', approvalItem2]
    ])

    const mockHost: ImApprovalSyncHost = {
      subscribeTurnCompletions: (sub) => {
        onStateCb = (st) =>
          sub.onState?.({
            scope,
            sessionId: st.sessionId,
            pendingPromptIds: st.pendingPromptIds
          })
        emitCb = (ev) =>
          sub.emit({
            type: 'prompt',
            prompt: {
              scope,
              sessionId: ev.prompt.sessionId,
              promptId: ev.prompt.promptId,
              raisedAt: 1000
            }
          })
        return () => undefined
      },
      currentWork: async () => null,
      approvalPrompt: async (_sid, id) => promptById.get(id) ?? null,
      respondToPrompt,
      cancel,
      deps: {
        store: {
          getConversation: () => ({ currentFence: 3 })
        }
      }
    }

    const sent: ImRenderedCardPayload[] = []
    const updated: ImRenderedCardPayload[] = []
    const sync = new ImBridgeApprovalSync({
      readConfig: async () => config,
      onProposalEvent: () => () => undefined,
      decideProposal: async () => ({ ok: false, code: 'not_found', message: 'nope' }),
      listPendingProposals: async () => [],
      botNameForSession: () => 'Coder',
      getHost: () => mockHost,
      onHostChanged: () => () => undefined,
      sendApprovalCard: async ({ card }) => {
        sent.push(card)
        return `msg-${sent.length}`
      },
      updateApprovalCard: async ({ card }) => {
        updated.push(card)
      },
      collectSecrets: async () => ['sk-top-secret-token-42']
    })
    sync.start()

    // Trigger inline prompt raised.
    emitCb?.({ type: 'prompt', prompt: { sessionId: 'sess-1', promptId: 'item-edit-1' } })
    await vi.waitFor(() => expect(sent).toHaveLength(2))
    expect(sent[0]!.markdown).not.toContain('sk-top-secret-token-42')
    expect(sent[0]!.markdown).toMatch(/redacted/i)

    // Deny button must call respondToPrompt with opt_reject + expectedRevision=7, NOT cancel!
    const denyAction = sent[0]!.actions.find((a) => a.id === 'deny')!
    const res = await sync.handleCallbackTap({
      channel: 'feishu',
      senderUserId: 'ou_owner',
      chatId: 'oc_dm_owner',
      token: denyAction.token
    })
    expect(res.ok).toBe(true)
    expect(cancelCalls).toHaveLength(0)
    expect(respondToPromptCalls).toHaveLength(1)
    const expectedFp = structuredAgentSessionPayloadFingerprint({
      method: 'agentSession.respondTo:approval',
      sessionId: 'sess-1',
      fields: { itemId: 'item-edit-1', expectedRevision: 7, optionId: 'opt_reject' }
    })
    expect(respondToPromptCalls[0]).toEqual([
      { callerKey: 'pelago-im-owner:feishu' },
      expect.objectContaining({
        kind: 'approval',
        itemId: 'item-edit-1',
        expectedRevision: 7,
        optionId: 'opt_reject',
        envelope: expect.objectContaining({ payloadFingerprint: expectedFp })
      })
    ])

    // Single-choice question without `questions` array derives `q1` (matching `agentSessionPromptQuestions`).
    const qExtracted = extractSingleChoiceQuestion({
      kind: 'question',
      question: 'Pick runtime?',
      options: [{ id: 'a', label: 'Node' }],
      resolution: { state: 'pending', selectedOptionId: null, resolvedBy: null, resolvedAt: null }
    })
    expect(qExtracted?.questionId).toBe('q1')

    // Desktop-first resolution via onState clears pending prompt & updates cards.
    sent.length = 0
    updated.length = 0
    onStateCb?.({ sessionId: 'sess-1', pendingPromptIds: ['item-edit-2'] })
    await vi.waitFor(() => expect(sent).toHaveLength(2))
    onStateCb?.({ sessionId: 'sess-1', pendingPromptIds: [] })
    await vi.waitFor(() => expect(updated).toHaveLength(2))
    expect(updated[0]!.actions).toHaveLength(0)
    sync.dispose()
  })
})

describe('Event Engine notify_im gate & built-in push toggles', () => {
  it('blocks notify_im in subordinate governance route scope and executes owner notify_im action', async () => {
    const notifyRoute: ZtcEventRoute = {
      id: 'route-im',
      name: 'Notify Owner',
      action: {
        kind: 'notify_im',
        target: 'owner_dm',
        channels: ['feishu'],
        titleTemplate: 'Build {{result.status}}',
        messageTemplate: 'Job {{subject}} finished',
        severity: 'critical'
      }
    }
    expect(routesStayWithinBotIds([notifyRoute], new Set(['bot-1']), [])).toBe(false)

    const notifyIm = vi.fn(async () => 'Sent IM notification to feishu')
    const rule: ZtcEventRule = {
      id: 'rule-1',
      name: 'CI Alert',
      enabled: true,
      eventTypes: ['worker.failed'],
      matchMode: 'all',
      routes: [notifyRoute],
      maxDepth: 5,
      cooldownMs: 0,
      failureCount: 0,
      circuitBroken: false,
      createdAt: 1000,
      updatedAt: 1000
    }
    const event: ZtcEventEnvelope = {
      eventId: 'evt-1',
      type: 'worker.failed',
      source: 'worker:ci',
      subject: 'release-build',
      occurredAt: 1000,
      correlationId: 'corr-1',
      rootKey: 'root-1',
      depth: 0,
      payload: {},
      result: { status: 'FAILED' }
    }
    const dispatch = await executeZtcEventRoute(
      {
        botCards: {
          upsert: vi.fn(),
          patchPoint: vi.fn()
        },
        wakeBot: vi.fn(async () => ''),
        runAutomation: vi.fn(async () => ''),
        runCommand: vi.fn(async () => ({ exitCode: 0, stdout: '', stderr: '', timedOut: false })),
        emitChained: vi.fn(async () => undefined),
        notifyIm
      },
      rule,
      notifyRoute,
      event
    )
    expect(dispatch.status).toBe('ok')
    expect(notifyIm).toHaveBeenCalledWith(
      expect.objectContaining({
        channels: ['feishu'],
        title: 'Build FAILED',
        message: 'Job release-build finished',
        severity: 'critical'
      })
    )
  })

  it('delivers built-in failFastAlerts only to opted-in channels with vault secrets scrubbed', async () => {
    const listeners: ((ev: ZtcEventEnvelope) => void)[] = []
    const delivered: { channel: ImBridgeChannelId; title: string; body: string }[] = []
    const config = makePairedConfig({ feishuFailFast: false })
    config.telegram.pushSubscriptions.failFastAlerts = true

    const push = new ImBridgeEventPush({
      onEventEmitted: (fn) => {
        listeners.push(fn)
        return () => {
          listeners.length = 0
        }
      },
      readConfig: async () => config,
      deliverNotice: async (input) => {
        delivered.push({ channel: input.channel, title: input.title, body: input.body })
      },
      collectSecrets: async () => ['tg-secret-token-xyz']
    })
    push.start()

    for (const fn of listeners) {
      fn({
        eventId: 'evt-fail',
        type: 'delegation.failed',
        source: 'delegation:d1',
        subject: 'Deploy',
        occurredAt: 1000,
        correlationId: 'c1',
        rootKey: 'r1',
        depth: 0,
        payload: { title: 'Deploy prod' },
        result: { error: 'Leaked tg-secret-token-xyz in stderr' }
      })
    }

    await vi.waitFor(() => expect(delivered).toHaveLength(1))
    expect(delivered[0]!.channel).toBe('telegram')
    expect(delivered[0]!.body).not.toContain('tg-secret-token-xyz')
    expect(delivered[0]!.body).toMatch(/redacted/i)
    push.dispose()
  })
})

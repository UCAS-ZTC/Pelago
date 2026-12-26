import { describe, expect, it, vi } from 'vitest'
import type { AgentJournalRenderItem } from '../../shared/agent-session/journal/agent-session-journal-types'
import {
  computeScreenAskIdForApprovalItem,
  computeScreenAskIdForExternalCliGate,
  computeScreenAskIdForProposal,
  ScreenAskConflictError
} from '../../shared/approvals/screen-ask-id'
import type {
  ExternalCliAskLifecycleEvent,
  UnifiedApprovalAsk
} from '../../shared/approvals/unified-approval-ask'
import {
  defaultImBridgeConfigFile,
  type ImBridgeChannelId,
  type ImBridgeConfigFile
} from '../../shared/im-bridge/im-bridge-schemas'
import type { PelagoGovernanceProposalRecord } from '../../shared/ztc-bots/pelago-governance-contract'
import { decideAndApplyPelagoProposal } from '../bots/pelago-org/pelago-proposal-decision'
import { validateJournalPendingPrompt } from '../native-chat/agent-session-journal/writing/journal-prompt-mutation'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { AGENT_HOOK_METHODS } from '../runtime/rpc/methods/agent-hooks/agent-hooks'
import { mapDispatcherError } from '../runtime/rpc/responses/dispatcher-error-response'
import { ImBridgeApprovalSync } from './im-bridge-approval-sync'
import { ImBridgeCommandRouter } from './im-bridge-command-router'
import type { ImInboundMessage } from './im-bridge-inbound-types'
import type { ImRenderedCardPayload } from './im-bridge-prompt-cards'

function makePairedConfig(): ImBridgeConfigFile {
  const base = defaultImBridgeConfigFile()
  base.feishu.enabled = true
  base.feishu.appId = 'cli_test'
  base.feishu.pairedOwner = { ownerUserId: 'ou_owner', dmChatId: 'oc_dm', pairedAt: 1000 }
  base.feishu.pushSubscriptions.inlineToolApprovals = true
  base.feishu.pushSubscriptions.governanceApprovals = true
  base.telegram.enabled = true
  base.telegram.pairedOwner = { ownerUserId: '777', dmChatId: '777', pairedAt: 1000 }
  base.telegram.pushSubscriptions.inlineToolApprovals = true
  base.telegram.pushSubscriptions.governanceApprovals = true
  return base
}

function makeCliAsk(overrides: Partial<UnifiedApprovalAsk> = {}): UnifiedApprovalAsk {
  const command = overrides.command ?? 'curl https://api.example.com'
  const toolName = overrides.toolName ?? 'Bash'
  const sessionId = overrides.sessionId ?? 'sess-cli-1'
  return {
    askId: 'cli-ask-1',
    screenAskId: computeScreenAskIdForExternalCliGate({
      sessionId,
      toolName,
      command,
      args: { command }
    }),
    source: 'external_cli_gate',
    agent: 'codex',
    sessionId,
    paneKey: 'tab-1:leaf-1',
    botId: 'bot-ops',
    botName: 'Ops Employee',
    toolName,
    title: 'CODEX · Bash',
    command,
    detail: 'Governed session requires owner confirmation.',
    failPolicy: 'fail-closed',
    options: [
      { id: 'allow', label: 'Allow', kind: 'allow_once' },
      { id: 'deny', label: 'Deny', kind: 'deny' }
    ],
    createdAt: 10_000,
    expiresAt: 130_000,
    ...overrides
  }
}

function makeProposal(overrides: Partial<PelagoGovernanceProposalRecord> = {}): PelagoGovernanceProposalRecord {
  return {
    proposalId: 'prop-99887766',
    action: 'bot.configure',
    actorBotId: 'bot-chief',
    actorBotName: 'Chief Bot',
    authorizedByBotId: null,
    delegationId: null,
    targetId: 'bot-dev',
    summary: 'Update routing rules',
    reason: 'Team policy update',
    payloadJson: JSON.stringify({ botId: 'bot-dev', command: 'apply-policy-v1' }),
    status: 'pending',
    createdAt: 5_000,
    decidedAt: null,
    decisionNote: null,
    ...overrides
  }
}

describe('IM Bridge external CLI ask cards, /approve slash commands, and 409 anti-race', () => {
  it('publishes scrubbed external CLI ask cards with screenAskId and resolves or returns 409 warning on stale tap', async () => {
    const listenerHolder: { fn: ((ev: ExternalCliAskLifecycleEvent) => void) | null } = { fn: null }
    const sent: { channel: ImBridgeChannelId; card: ImRenderedCardPayload }[] = []
    const updated: { channel: ImBridgeChannelId; messageId: string; card: ImRenderedCardPayload }[] = []
    const secretVal = ['sk', 'live', 'secret', '999988887777'].join('-')
    const liveAsk = makeCliAsk({ command: `export TOKEN=${secretVal} && git push` })
    const resolveExternalCliAsk = vi.fn(({ expectedScreenAskId }: { expectedScreenAskId?: string }) => {
      if (expectedScreenAskId !== liveAsk.screenAskId) {
        throw new ScreenAskConflictError({
          expectedScreenAskId: expectedScreenAskId ?? '',
          actualScreenAskId: 'ask-ffffffffffffffff'
        })
      }
      return { ask: liveAsk, decision: 'allow' as const }
    })

    const sync = new ImBridgeApprovalSync({
      readConfig: async () => makePairedConfig(),
      onProposalEvent: () => () => {},
      onExternalCliAskEvent: (listener) => {
        listenerHolder.fn = listener
        return () => {
          listenerHolder.fn = null
        }
      },
      listPendingProposals: async () => [],
      decideProposal: async () => ({ ok: false, code: 'not_found', message: 'none' }),
      resolveExternalCliAsk,
      botNameForSession: () => undefined,
      sendApprovalCard: async ({ channel, card }) => {
        sent.push({ channel, card })
        return `msg-${channel}-${sent.length}`
      },
      updateApprovalCard: async ({ channel, messageId, card }) => {
        updated.push({ channel, messageId, card })
      },
      collectSecrets: async () => [secretVal],
      getHost: () => null,
      onHostChanged: () => () => {}
    })

    sync.start()
    listenerHolder.fn?.({ kind: 'opened', ask: liveAsk })

    await vi.waitFor(() => {
      expect(sent).toHaveLength(2)
    })

    for (const item of sent) {
      expect(item.card.markdown).toContain(liveAsk.screenAskId)
      expect(item.card.markdown).not.toContain(secretVal)
      expect(item.card.actions).toHaveLength(2)
    }

    // Happy path: owner taps Allow on Feishu card -> forwards matching expectedScreenAskId.
    const allowToken = sent[0].card.actions[0].token
    const okOutcome = await sync.handleCallbackTap({
      channel: sent[0].channel,
      senderUserId: sent[0].channel === 'feishu' ? 'ou_owner' : '777',
      chatId: sent[0].channel === 'feishu' ? 'oc_dm' : '777',
      messageId: 'msg-feishu-1',
      token: allowToken
    })
    expect(okOutcome.ok).toBe(true)
    expect(resolveExternalCliAsk).toHaveBeenCalledWith({
      askId: liveAsk.askId,
      decision: 'allow',
      expectedScreenAskId: liveAsk.screenAskId,
      resolvedBy: `im-bridge:${sent[0].channel}`
    })

    // Stale conflict path: publish second ask, simulate prompt replaced before owner taps -> 409 warning.
    const secondAsk = makeCliAsk({ askId: 'cli-ask-2', command: 'npm publish' })
    resolveExternalCliAsk.mockImplementationOnce(() => {
      throw new ScreenAskConflictError({
        expectedScreenAskId: secondAsk.screenAskId,
        actualScreenAskId: 'ask-9999999999999999'
      })
    })
    listenerHolder.fn?.({ kind: 'opened', ask: secondAsk })
    await vi.waitFor(() => {
      expect(sent).toHaveLength(4)
    })
    const staleOutcome = await sync.handleCallbackTap({
      channel: sent[2].channel,
      senderUserId: sent[2].channel === 'feishu' ? 'ou_owner' : '777',
      chatId: sent[2].channel === 'feishu' ? 'oc_dm' : '777',
      messageId: 'msg-feishu-3',
      token: sent[2].card.actions[0].token
    })
    expect(staleOutcome.ok).toBe(false)
    expect(staleOutcome.toastType).toBe('warning')
    expect(staleOutcome.toastText).toMatch(/409|changed|expired/i)
    sync.dispose()
  })

  it('supports /approvals, /approve, and /deny slash commands with ScreenAskID 409 anti-race', async () => {
    const cliAsk = makeCliAsk({ askId: 'cli-ask-slash', command: 'git reset --hard' })
    const proposal = makeProposal()
    const proposalScreenId = computeScreenAskIdForProposal(proposal)
    const resolveExternalCliAsk = vi.fn(({ expectedScreenAskId }: { expectedScreenAskId?: string }) => {
      if (expectedScreenAskId !== cliAsk.screenAskId) {
        throw new ScreenAskConflictError({
          expectedScreenAskId: expectedScreenAskId ?? '',
          actualScreenAskId: cliAsk.screenAskId
        })
      }
      return { ask: cliAsk, decision: 'allow' as const }
    })
    const decideProposal = vi.fn(async ({ expectedScreenAskId }: { expectedScreenAskId?: string }) => {
      if (expectedScreenAskId !== proposalScreenId) {
        return {
          ok: false as const,
          code: 'screen_ask_conflict' as const,
          statusCode: 409 as const,
          expectedScreenAskId,
          actualScreenAskId: proposalScreenId,
          message: '409 conflict'
        }
      }
      return { ok: true as const, proposal: { ...proposal, status: 'rejected' as const }, audit: null }
    })

    const router = new ImBridgeCommandRouter({
      pairing: { verifyAndBind: vi.fn() },
      listBots: () => [],
      listDepartments: async () => [],
      listDelegations: async () => [],
      listPendingProposals: async () => [proposal],
      listPendingExternalCliAsks: async () => [cliAsk],
      listRecentEvents: async () => [],
      listEventRules: async () => [],
      listPendingInlineApprovals: async () => [],
      isBotSessionWorking: () => false,
      setActiveBotId: async () => {},
      stopBotSession: async () => ({ stopped: false, message: '' }),
      switchBotModel: async () => '',
      resolveExternalCliAsk,
      decideProposal,
      collectSecrets: async () => []
    })

    const msg = (text: string): ImInboundMessage => ({
      channel: 'telegram',
      chatId: '777',
      senderUserId: '777',
      isPrivateChat: true,
      messageId: 'm1',
      text,
      timestampMs: Date.now()
    })

    const listed = await router.tryHandleOwnerCommand(msg('/approvals'), {})
    expect(listed?.replyText).toContain(cliAsk.screenAskId)
    expect(listed?.replyText).toContain(proposalScreenId)

    // Wrong screenAskId MUST fail with 409 and never approve!
    const staleCli = await router.tryHandleOwnerCommand(
      msg(`/approve ${cliAsk.askId} ask-0000000000000000`),
      {}
    )
    expect(staleCli?.replyText).toContain('409')

    const staleProp = await router.tryHandleOwnerCommand(
      msg(`/deny ${proposal.proposalId} ask-0000000000000000`),
      {}
    )
    expect(staleProp?.replyText).toContain('409')

    // Matching screenAskId succeeds.
    const okCli = await router.tryHandleOwnerCommand(
      msg(`/approve ${cliAsk.askId} ${cliAsk.screenAskId}`),
      {}
    )
    expect(okCli?.replyText).toContain('Allowed')

    const okProp = await router.tryHandleOwnerCommand(
      msg(`/deny ${proposal.proposalId} ${proposalScreenId}`),
      {}
    )
    expect(okProp?.replyText).toContain('Rejected')
  })

  it('rejects stale expectedScreenAskId in governance decision, structured prompt validation, and RPC error mapping', async () => {
    const proposal = makeProposal()
    const decideProposalSpy = vi.fn()
    const fakeRuntime = {
      pelagoOrg: {
        getProposal: vi.fn(async () => proposal),
        decideProposal: decideProposalSpy
      }
    } as unknown as OrcaRuntimeService

    const govConflict = await decideAndApplyPelagoProposal(fakeRuntime, {
      proposalId: proposal.proposalId,
      decision: 'approved',
      expectedScreenAskId: 'ask-deadbeef00000000'
    })
    expect(govConflict).toMatchObject({
      ok: false,
      code: 'screen_ask_conflict',
      statusCode: 409,
      expectedScreenAskId: 'ask-deadbeef00000000',
      actualScreenAskId: computeScreenAskIdForProposal(proposal)
    })
    expect(decideProposalSpy).not.toHaveBeenCalled()

    // Structured prompt validation returns typed 409 refusal details on content mismatch.
    const renderItem: AgentJournalRenderItem = {
      itemId: 'turn-1:item-1',
      revision: 3,
      sequence: 1,
      observedAt: 1000,
      body: {
        kind: 'approval',
        title: 'Run shell',
        toolName: 'Bash',
        detail: 'rm -rf /tmp/changed',
        options: [
          { id: 'allow', label: 'Allow', intent: 'allow_once' },
          { id: 'deny', label: 'Deny', intent: 'reject_once' }
        ],
        resolution: { state: 'pending', selectedOptionId: null, resolvedBy: null, resolvedAt: null }
      }
    }
    const livePromptHash = computeScreenAskIdForApprovalItem('sess-1', renderItem.body as Extract<AgentJournalRenderItem['body'], { kind: 'approval' }>)
    expect(
      validateJournalPendingPrompt(renderItem, 'sess-1', {
        itemId: renderItem.itemId,
        expectedRevision: 3,
        expectedScreenAskId: livePromptHash,
        kind: 'approval'
      }).ok
    ).toBe(true)

    const promptConflict = validateJournalPendingPrompt(renderItem, 'sess-1', {
      itemId: renderItem.itemId,
      expectedRevision: 3,
      expectedScreenAskId: 'ask-1234123412341234',
      kind: 'approval'
    })
    expect(promptConflict.ok).toBe(false)
    if (!promptConflict.ok) {
      expect(promptConflict.refusal.code).toBe('agent_session_item_revision_stale')
      expect(promptConflict.refusal.details).toMatchObject({
        statusCode: 409,
        expectedScreenAskId: 'ask-1234123412341234',
        actualScreenAskId: livePromptHash
      })
    }

    // RPC dispatcher maps ScreenAskConflictError cleanly to code `screen_ask_conflict` + statusCode 409.
    const rpcErr = mapDispatcherError(
      { id: 'req-1', method: 'agentHooks.resolvePendingAsk', params: {}, authToken: 'test-token' },
      { runtimeId: 'rt-1' },
      new ScreenAskConflictError({
        expectedScreenAskId: 'ask-1111111111111111',
        actualScreenAskId: 'ask-2222222222222222'
      })
    )
    expect(rpcErr.ok).toBe(false)
    if (!rpcErr.ok) {
      expect(rpcErr.error.code).toBe('screen_ask_conflict')
      expect(rpcErr.error.data).toMatchObject({
        statusCode: 409,
        expectedScreenAskId: 'ask-1111111111111111',
        actualScreenAskId: 'ask-2222222222222222'
      })
    }

    // Owner-only RPC guard blocks non-human callers on agentHooks.listPendingAsks & resolvePendingAsk.
    const listMethod = AGENT_HOOK_METHODS.find((m) => m.name === 'agentHooks.listPendingAsks')
    const resolveMethod = AGENT_HOOK_METHODS.find((m) => m.name === 'agentHooks.resolvePendingAsk')
    expect(listMethod).toBeDefined()
    expect(resolveMethod).toBeDefined()
    expect(() =>
      listMethod?.handler({}, { callerBotId: 'bot-untrusted' } as never)
    ).toThrow(/human owner/i)
    expect(() =>
      resolveMethod?.handler(
        { askId: 'a1', decision: 'allow' },
        { callerBotId: 'bot-untrusted' } as never
      )
    ).toThrow(/human owner/i)
  })
})

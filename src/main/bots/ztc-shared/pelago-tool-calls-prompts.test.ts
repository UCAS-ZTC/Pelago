// What employees are told with the tool entrance off and on: same words for Pelago Direct, no longer, only tools that exist.
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import type { Bot, BotAgent } from '../../../shared/bot-types'
import type { BotGroupMessage } from '../../../shared/bots/bot-group'
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import {
  automationOutcomeFollowupPrompt,
  automationOutcomeInstruction
} from '../../automations/bot-automation-outcome-flow'
import {
  toolEntranceSection,
  updatedToolInstructions
} from '../../pelago-tools/entrance/tool-entrance-instructions'
import { formatMessageBanner } from '../../runtime/orchestration/mailbox/formatting/message-formatting'
import { resolveBotHandoffHandling } from '../../runtime/rpc/methods/orchestration/messaging/bot-handoff-delegation-hook'
import { statusNoteInstead } from '../../runtime/rpc/methods/orchestration/messaging/bot-status-note'
import { supportedLegacyHints } from '../../runtime/rpc/orchestration/compatibility/orchestration-legacy-operation'
import { BOT_ORCA_CLI } from '../bot-cli-command'
import { botGroupTurnBody } from '../bot-group-turn-body'
import { localBotHomeFilesystem } from '../bot-home'
import { botRulesSections, buildBotPreamble } from '../bot-preamble'
import { botRequestView, type BotRequestRecord } from '../bot-request-view'
import { buildApprovalRequestPrompt } from '../pelago-org/pelago-approval-request-prompt'
import { notifyBatchBarrierIfComplete } from '../pelago-org/pelago-delegation-batch-barrier'
import { notifyIncompleteExpectedBatchesOnIssuerTurnEnd } from '../pelago-org/pelago-delegation-batch-incomplete'
import { notifyOrQueueBatchInterimReview } from '../pelago-org/pelago-delegation-batch-interim'
import { escalatePelagoDelegation } from '../pelago-org/pelago-delegation-escalate'
import { deliverUpwardAnswerToAsker } from '../pelago-org/pelago-delegation-question-answer-delivery'
import { detectApprovalRequestInQuestion } from '../pelago-org/pelago-delegation-question-guards'
import {
  buildDelegationQuestionPrompt,
  buildIssuerCheckInPrompt
} from '../pelago-org/pelago-delegation-question-prompts'
import { askDelegationQuestion } from '../pelago-org/pelago-delegation-questions'
import { escalateReviewToSuperiorOrOwner } from '../pelago-org/pelago-delegation-review-escalation'
import {
  SUBMITTED_REVIEW_REMIND_MS,
  sweepSubmittedPelagoDelegations
} from '../pelago-org/pelago-delegation-review-watchdog'
import { PelagoDelegationSupervisor } from '../pelago-org/pelago-delegation-supervisor'
import {
  deliverPelagoReworkTurn,
  retryFailedSubordinateTurn
} from '../pelago-org/pelago-delegation-turn-helpers'
import { wakeDelegationSuperior } from '../pelago-org/pelago-delegation-wake'
import { sweepStalledPelagoDelegations } from '../pelago-org/pelago-delegation-watchdog'
import { formatMatterRequestCommand } from '../pelago-org/pelago-matter-request-tool-match'
import { askInsteadOfGuessingNote } from '../pelago-pipelines/pelago-pipeline-step-prompt'
import { resetToolEntranceEnabledCache } from './pelago-calls-tools'
import { assertOnlyCardedToolsInOnSnapshot } from './pelago-tool-calls-card-audit.test-helper'
import {
  buildPelagoOrgRosterSection,
  buildPelagoVaultMetadataSection
} from './pelago-org-preamble'
import {
  makeSnapshotBot,
  makeSnapshotDelegation,
  makeSnapshotMemFs,
  makeSnapshotProposals,
  makeSnapshotQuestion,
  makeSnapshotSupervisorDepsFactory,
  MOCK_VAULT_META,
  SAMPLE_DEPT,
  SAMPLE_MESSAGE_ROW,
  SNAPSHOT_NOW
} from './pelago-tool-calls-prompts.test-fixture'

vi.mock('../pelago-vault/pelago-credential-vault-store', () => ({
  listAuthorizedVaultMetadataForBot: async () => [...MOCK_VAULT_META],
  collectAllPelagoCredentialVaultSecrets: async () => []
}))

const ENGINES = ['pelago-direct', 'antigravity', 'codex'] as const
const ROLES = ['chief', 'lead', 'member'] as const

const ORIGINAL_PLATFORM = process.platform
let readTextSpy: ReturnType<typeof vi.spyOn> | null = null
let mockedToolEntranceEnabled = false

beforeAll(() => {
  Object.defineProperty(process, 'platform', { value: 'linux', configurable: true })
  readTextSpy = vi.spyOn(localBotHomeFilesystem, 'readText').mockImplementation(async (target) => {
    if (target.endsWith('defaults.json')) {
      return JSON.stringify({ toolEntranceEnabled: mockedToolEntranceEnabled })
    }
    return null
  })
})

afterEach(() => {
  resetToolEntranceEnabledCache(false)
})

afterAll(() => {
  resetToolEntranceEnabledCache(false)
  readTextSpy?.mockRestore()
  Object.defineProperty(process, 'platform', { value: ORIGINAL_PLATFORM, configurable: true })
})

async function capturePromptsForEngine(engine: BotAgent) {
  const chief = makeSnapshotBot('chief-1', 'Chief', engine, { role: 'chief', managerBotId: null })
  const lead = makeSnapshotBot('lead-1', 'Lead', engine, {
    role: 'lead',
    managerBotId: 'chief-1',
    departmentId: 'dept-eng'
  })
  const member = makeSnapshotBot('member-1', 'Member', engine, {
    role: 'member',
    managerBotId: 'lead-1',
    departmentId: 'dept-eng'
  })
  const peer = makeSnapshotBot('peer-1', 'Peer', engine, { role: 'member', managerBotId: 'chief-1' })
  const allBots = [chief, lead, member, peer]
  const fs = makeSnapshotMemFs({
    'SOUL.md': '# Role\n\nDeliver accurate and concise work.',
    'MEMORY.md': '- 2026-12-30 Keep updates factual.'
  })
  const botsRoot = '/virtual-bots'

  const botByRole: Record<(typeof ROLES)[number], Bot> = { chief, lead, member }
  const initialRules: Record<string, unknown> = {}
  for (const role of ROLES) {
    const bot = botByRole[role]
    const preamble = buildBotPreamble({
      name: bot.name,
      agent: engine,
      soul: '# Role\n\nDeliver accurate and concise work.',
      memory: '- 2026-12-30 Keep updates factual.',
      cloudCompat: false,
      orgTier: role
    })
    const orgRoster = await buildPelagoOrgRosterSection({
      selfBotId: bot.id,
      sessionAgent: engine,
      allBots,
      departments: [SAMPLE_DEPT],
      policy: 'balanced',
      locale: 'en',
      fs,
      botsRoot
    })
    const vaultMetadata = await buildPelagoVaultMetadataSection(
      bot.id,
      bot.org?.departmentId ?? null,
      engine
    )
    const toolEntrance = await toolEntranceSection(engine)
    const combinedInitial = [preamble, orgRoster, toolEntrance].filter(Boolean).join('\n\n')
    const combinedInitialWithVault = [preamble, orgRoster, vaultMetadata, toolEntrance]
      .filter(Boolean)
      .join('\n\n')
    initialRules[role] = {
      preamble,
      orgRoster,
      vaultMetadata,
      toolEntrance,
      combinedInitialChars: combinedInitial.length,
      combinedInitialWithVaultChars: combinedInitialWithVault.length
    }
  }

  const flatSelf = makeSnapshotBot('solo-1', 'Solo', engine)
  const flatPeer = makeSnapshotBot('solo-2', 'Helper', engine)
  const flatMode = {
    botRules: botRulesSections(engine, false, 'flat'),
    orgRoster: await buildPelagoOrgRosterSection({
      selfBotId: flatSelf.id,
      sessionAgent: engine,
      allBots: [flatSelf, flatPeer],
      departments: [],
      policy: 'balanced',
      locale: 'en',
      fs,
      botsRoot
    })
  }

  const capturedStarts: string[] = []
  const capturedSends: string[] = []
  const baseDel = makeSnapshotDelegation()
  const makeDeps = makeSnapshotSupervisorDepsFactory(
    allBots,
    baseDel,
    capturedStarts,
    capturedSends
  )

  capturedStarts.length = 0
  await new PelagoDelegationSupervisor(makeDeps()).dispatch({
    issuerBot: lead,
    issuerSessionId: 'sess-lead-1',
    toBot: member.id,
    title: 'Prepare Q4 summary',
    body: 'Summarize Q4 revenue and key highlights.',
    acceptanceCriteria: 'Include regional totals.'
  })
  const directiveDispatch = capturedStarts[0] ?? ''

  capturedStarts.length = 0
  await retryFailedSubordinateTurn(
    makeDeps(
      {},
      {
        resolveDelegationRetry: async () => ({
          bot: member,
          meta: { taskKind: 'delegation_general', agent: engine, routingSource: 'retry' }
        })
      }
    ),
    baseDel,
    'network timeout',
    SNAPSHOT_NOW
  )
  const directiveRetryFailed = capturedStarts[0] ?? ''

  capturedStarts.length = 0
  await sweepStalledPelagoDelegations(
    makeDeps(
      { listStallCandidates: async () => [baseDel] },
      {
        resolveDelegationRetry: async () => ({
          bot: member,
          meta: { taskKind: 'delegation_general', agent: engine, routingSource: 'retry' }
        })
      }
    ),
    SNAPSHOT_NOW
  )
  const directiveRetryStalled = capturedStarts[0] ?? ''

  capturedStarts.length = 0
  await deliverUpwardAnswerToAsker({
    deps: makeDeps({}, { hasSession: () => false }),
    now: SNAPSHOT_NOW,
    question: makeSnapshotQuestion(),
    delegation: baseDel,
    askerBot: member,
    answererLabel: 'Lead',
    answerText: 'Include APAC renewals.',
    tainted: false
  })
  const directiveContinueFresh = capturedStarts[0] ?? ''

  capturedSends.length = 0
  await deliverPelagoReworkTurn({
    deps: makeDeps(),
    assignee: member,
    record: baseDel,
    rejected: baseDel,
    callerBot: lead,
    nextRevision: 1,
    now: SNAPSHOT_NOW
  })
  const reworkDefaultFeedback = capturedSends[0] ?? ''

  capturedSends.length = 0
  const submittedDel = makeSnapshotDelegation({
    status: 'submitted',
    settledAt: SNAPSHOT_NOW - 15 * 60_000
  })
  await wakeDelegationSuperior(
    makeDeps({ getDelegation: async () => submittedDel }),
    submittedDel,
    'reported',
    'Finished Q4 draft.'
  )
  const superiorWakeReported = capturedSends[0] ?? ''

  capturedSends.length = 0
  const failedDel = makeSnapshotDelegation({
    status: 'failed',
    lastError: 'Missing source sheet.'
  })
  await wakeDelegationSuperior(
    makeDeps({ getDelegation: async () => failedDel }),
    failedDel,
    'failed',
    'Missing source sheet.'
  )
  const superiorWakeFailed = capturedSends[0] ?? ''

  capturedSends.length = 0
  const overdueSubmitted = makeSnapshotDelegation({
    status: 'submitted',
    settledAt: SNAPSHOT_NOW - SUBMITTED_REVIEW_REMIND_MS - 60_000,
    updatedAt: SNAPSHOT_NOW - SUBMITTED_REVIEW_REMIND_MS - 60_000
  })
  await sweepSubmittedPelagoDelegations(
    makeDeps({
      listSubmittedReviewCandidates: async () => [overdueSubmitted],
      getDelegation: async () => overdueSubmitted,
      updateDelegation: async (_id: string, patch: Partial<PelagoDelegationRecord>) => ({
        ...overdueSubmitted,
        ...patch
      })
    }),
    SNAPSHOT_NOW
  )
  const reviewReminder = capturedSends[0] ?? ''

  capturedSends.length = 0
  await escalateReviewToSuperiorOrOwner({
    deps: makeDeps({
      updateDelegation: async (_id: string, patch: Partial<PelagoDelegationRecord>) => ({
        ...overdueSubmitted,
        ...patch
      })
    }),
    fresh: overdueSubmitted,
    now: SNAPSHOT_NOW,
    bots: allBots,
    departments: [SAMPLE_DEPT],
    currentTargetId: lead.id,
    currentBot: lead,
    assigneeName: member.name,
    notifiedSet: new Set(),
    superiorUnavailable: false,
    elapsedMin: 45
  })
  const reviewEscalated = capturedSends[0] ?? ''

  capturedSends.length = 0
  const batchSib1 = makeSnapshotDelegation({
    delegationId: 'D-BATCH-1',
    batchId: 'B-Q4',
    expectedCount: 3,
    notifyPolicy: 'batch_all',
    status: 'submitted',
    issuerBotId: chief.id,
    issuerSessionId: chief.chatSessionId
  })
  const batchSib2 = makeSnapshotDelegation({
    delegationId: 'D-BATCH-2',
    batchId: 'B-Q4',
    expectedCount: 3,
    notifyPolicy: 'batch_all',
    status: 'submitted',
    assigneeBotId: peer.id,
    issuerBotId: chief.id,
    issuerSessionId: chief.chatSessionId
  })
  const batchSib3 = makeSnapshotDelegation({
    delegationId: 'D-BATCH-3',
    batchId: 'B-Q4',
    expectedCount: 3,
    notifyPolicy: 'batch_all',
    status: 'failed',
    lastError: 'Timed out',
    issuerBotId: chief.id,
    issuerSessionId: chief.chatSessionId
  })
  await notifyBatchBarrierIfComplete(
    makeDeps({ listBatchDelegations: async () => [batchSib1, batchSib2, batchSib3] }),
    batchSib1,
    SNAPSHOT_NOW
  )
  const batchComplete = capturedSends[0] ?? ''

  capturedSends.length = 0
  await notifyIncompleteExpectedBatchesOnIssuerTurnEnd(
    makeDeps({
      listIncompleteExpectedBatches: async () => [
        {
          batchId: 'B-Q4',
          issuerBotId: chief.id,
          parentDelegationId: null,
          expectedCount: 3,
          dispatchedCount: 1,
          activeCount: 1,
          maxUpdatedAt: SNAPSHOT_NOW - 60_000,
          maxTimeoutMs: 30 * 60_000
        }
      ],
      listBatchDelegations: async () => [batchSib1]
    }),
    new Map(),
    SNAPSHOT_NOW,
    { botId: chief.id, sessionId: chief.chatSessionId!, outcome: 'success' }
  )
  const batchIncomplete = capturedSends[0] ?? ''

  capturedSends.length = 0
  const runningSib = makeSnapshotDelegation({
    delegationId: 'D-BATCH-RUN',
    batchId: 'B-Q4',
    expectedCount: 2,
    notifyPolicy: 'batch_all',
    status: 'in_progress',
    assigneeBotId: peer.id,
    issuerBotId: chief.id,
    issuerSessionId: chief.chatSessionId
  })
  await notifyOrQueueBatchInterimReview(
    makeDeps({ listBatchDelegations: async () => [batchSib1, runningSib] }),
    batchSib1,
    SNAPSHOT_NOW
  )
  const batchInterim = capturedSends[0] ?? ''

  const proposals = makeSnapshotProposals(member)
  const approvalWork = buildApprovalRequestPrompt(proposals.work, 'Prepare Q4 summary', engine)
  const approvalNotes = buildApprovalRequestPrompt(proposals.notes, null, engine)

  const delegationQuestion = buildDelegationQuestionPrompt({
    question: makeSnapshotQuestion(),
    askerName: member.name,
    targetAgent: engine,
    hasSuperior: true
  })
  const issuerCheckIn = buildIssuerCheckInPrompt({
    question: makeSnapshotQuestion({
      direction: 'downward',
      questionText: 'How is the Q4 draft going?'
    }),
    issuerLabel: lead.name,
    assigneeAgent: engine
  })
  const questionApprovalHintSkip =
    detectApprovalRequestInQuestion('Can I skip the verification step?', engine)?.reminder ?? ''
  const questionApprovalHintTool =
    detectApprovalRequestInQuestion('Can I use an outside tool here?', engine)?.reminder ?? ''

  const questionScheduledRedirect = (
    await askDelegationQuestion(
      makeDeps({}, { isScheduledAutomationSession: () => true }),
      SNAPSHOT_NOW,
      { callerBot: member, callerSessionId: 'sess-auto-1', question: 'Need owner approval?' }
    )
  ).message
  const escalateScheduledRedirect =
    (
      await escalatePelagoDelegation(
        makeDeps({}, { isScheduledAutomationSession: () => true }),
        SNAPSHOT_NOW,
        { callerBot: member, callerSessionId: 'sess-auto-1', reason: 'Missing account login' }
      )
    ).message ?? ''

  const subA = makeSnapshotDelegation({
    delegationId: 'D-SUB-1',
    issuerBotId: lead.id,
    assigneeBotId: member.id,
    status: 'submitted'
  })
  const subB = makeSnapshotDelegation({
    delegationId: 'D-SUB-2',
    issuerBotId: lead.id,
    assigneeBotId: member.id,
    status: 'submitted',
    title: 'Prepare Q4 appendix'
  })
  const handoffRes = await resolveBotHandoffHandling(
    {
      runtime: {
        bots: { list: () => allBots, enabled: () => true },
        pelagoOrg: {
          listDepartments: async () => [SAMPLE_DEPT],
          store: () => ({
            findActiveDelegationBySession: async () => null,
            listDelegations: async () => [subA, subB]
          })
        }
      }
    } as never,
    { params: { type: 'handoff', subject: 'Revise figures', body: 'Fix row 3.' }, to: 'bot:Member' },
    {
      bot: lead,
      sessionId: 'sess-lead-1',
      turn: { actingOnRequestId: null, askers: [{ kind: 'owner' }], typedByOwner: true }
    } as never,
    { bot: member, via: 'alias', chat: null } as never
  )
  const handoffAmbiguousRework =
    handoffRes.kind === 'handled'
      ? String((handoffRes.result.receipt as { next?: string }).next ?? '')
      : ''

  const matterRequestUseTool = formatMatterRequestCommand(engine, 'use-tool', 'web')
  const matterRequestSkipStep = formatMatterRequestCommand(engine, 'skip-step', 'grounding')
  const groupMsg: BotGroupMessage = {
    id: 'post-1',
    groupId: 'room-1',
    sequence: 1,
    author: { kind: 'owner' },
    text: 'Please review Q4 numbers together.',
    createdAt: 0,
    turns: []
  }
  const groupTurnBody = botGroupTurnBody({
    message: groupMsg,
    original: groupMsg,
    botName: lead.name,
    roomName: 'Engineering',
    context: 'Owner: Please review Q4 numbers together.',
    roomMembers: [
      { name: lead.name, role: 'lead', isSelf: true },
      { name: member.name, role: 'member' }
    ],
    botAgent: engine
  })
    .blocks.map((b) => ('text' in b ? b.text : ''))
    .join('\n')
  const pipelineAskNote = askInsteadOfGuessingNote(engine)
  const outcomeInstruction = automationOutcomeInstruction(engine)
  const outcomeFollowup = automationOutcomeFollowupPrompt(engine)

  const messageBanner = formatMessageBanner(SAMPLE_MESSAGE_ROW, {
    recipientAgent: engine,
    cliCommand: 'orca'
  })
  const sampleBotReq: BotRequestRecord = {
    fromBotId: lead.id,
    fromBotName: lead.name,
    toBotId: member.id,
    toBotName: member.name,
    purpose: 'question',
    depth: 1,
    askers: [{ kind: 'owner' }],
    request: 'Confirm Q4 total',
    conversation: null
  }
  const botRequestViewAnswer = botRequestView(sampleBotReq, 'msg_snap_1', lead.name, {
    recipientAgent: engine
  }).answer
  const legacyHints = supportedLegacyHints(
    SAMPLE_MESSAGE_ROW,
    { role: 'coordinator', terminal_handle: SAMPLE_MESSAGE_ROW.to_handle } as never,
    'pelago',
    { recipientAgent: engine }
  )

  const captureStatusNoteError = async (
    items: { number: number; title: string }[],
    waitingAsks: { id: string; purpose: string; record: string }[] = []
  ) => {
    const runtime = {
      bots: { list: () => allBots, enabled: () => true },
      getOrchestrationDb: () => ({
        db: { prepare: () => ({ all: () => waitingAsks, get: () => undefined }) }
      }),
      botItems: {
        chatRootOf: (sid: string) => sid,
        store: () => ({
          get: async () => null,
          getStatus: async () => 'open',
          list: async () => ({ items, counts: { open: items.length } })
        })
      }
    }
    try {
      await statusNoteInstead(
        { runtime } as never,
        { params: { type: 'status', subject: 'Progress update' }, to: 'bot:Lead' },
        { bot: member, sessionId: 'sess-member-1', turn: { actingOnRequestId: null } } as never,
        { bot: lead, via: 'alias', chat: null } as never
      )
      return ''
    } catch (err) {
      return err instanceof Error ? err.message : String(err)
    }
  }
  const statusNoteZeroItems = await captureStatusNoteError([])
  const statusNoteMultiItems = await captureStatusNoteError([
    { number: 1, title: 'Q4 summary' },
    { number: 2, title: 'Budget check' }
  ])
  const statusWaitingAsk = await captureStatusNoteError(
    [],
    [{ id: 'msg_wait_1', purpose: 'question', record: '{}' }]
  )

  return {
    initialRules,
    flatMode,
    prompts: {
      directiveDispatch,
      directiveRetryFailed,
      directiveRetryStalled,
      directiveContinueFresh,
      reworkDefaultFeedback,
      superiorWakeReported,
      superiorWakeFailed,
      reviewReminder,
      reviewEscalated,
      batchComplete,
      batchIncomplete,
      batchInterim,
      approvalWork,
      approvalNotes,
      delegationQuestion,
      issuerCheckIn,
      questionApprovalHintSkip,
      questionApprovalHintTool,
      questionScheduledRedirect,
      escalateScheduledRedirect,
      handoffAmbiguousRework,
      matterRequestUseTool,
      matterRequestSkipStep,
      groupTurnBody,
      pipelineAskNote,
      outcomeInstruction,
      outcomeFollowup,
      messageBanner,
      botRequestViewAnswer,
      legacyHints,
      statusNoteZeroItems,
      statusNoteMultiItems,
      statusWaitingAsk
    }
  }
}

async function buildSnapshot(toolEntranceEnabled: boolean) {
  mockedToolEntranceEnabled = toolEntranceEnabled
  resetToolEntranceEnabledCache(toolEntranceEnabled)
  const engines: Record<string, unknown> = {}
  for (const engine of ENGINES) {
    engines[engine] = await capturePromptsForEngine(engine)
  }
  return {
    toolEntranceEnabled,
    ...(toolEntranceEnabled ? { updatedToolInstructions: updatedToolInstructions() } : {}),
    engines
  }
}

describe('what employees are told with the tool entrance on', () => {
  it('keeps the words for Pelago Direct, and never makes the first instructions longer', async () => {
    const offSnap = await buildSnapshot(false)
    const onSnap = await buildSnapshot(true)
    // Pelago Direct must be 100% identical between OFF and ON.
    expect(onSnap.engines['pelago-direct']).toEqual(offSnap.engines['pelago-direct'])

    // Initial rule set when ON must never be longer than OFF across all 3 engines x 3 roles.
    for (const engine of ENGINES) {
      const offEngine = offSnap.engines[engine] as {
        initialRules: Record<string, { combinedInitialChars: number; combinedInitialWithVaultChars: number; toolEntrance: string | null }>
        prompts: Record<string, string | string[]>
      }
      const onEngine = onSnap.engines[engine] as typeof offEngine
      for (const role of ROLES) {
        expect(
          onEngine.initialRules[role]!.combinedInitialChars,
          `${engine}/${role} combinedInitialChars`
        ).toBeLessThanOrEqual(offEngine.initialRules[role]!.combinedInitialChars)
        expect(
          onEngine.initialRules[role]!.combinedInitialWithVaultChars,
          `${engine}/${role} combinedInitialWithVaultChars`
        ).toBeLessThanOrEqual(offEngine.initialRules[role]!.combinedInitialWithVaultChars)
        if (engine === 'pelago-direct') {
          expect(onEngine.initialRules[role]!.toolEntrance).toBeNull()
        } else {
          expect(onEngine.initialRules[role]!.toolEntrance).toContain('### Pelago tools')
        }
      }

      // Fallback CLI report line appears ONLY in directive prompts for Antigravity/Codex when ON.
      const fallbackSnippet = `If those tools are missing from your tool list, report with \`${BOT_ORCA_CLI} bot report --delegation D-20261231-001 --summary "<deliverable>"\`.`
      const directiveKeys = new Set([
        'directiveDispatch',
        'directiveRetryFailed',
        'directiveRetryStalled',
        'directiveContinueFresh'
      ])
      for (const [key, value] of Object.entries(onEngine.prompts)) {
        const joined = Array.isArray(value) ? value.join('\n') : value
        if (engine !== 'pelago-direct' && directiveKeys.has(key)) {
          expect(joined, `${engine}.${key} should include short fallback`).toContain(fallbackSnippet)
        } else {
          expect(joined, `${engine}.${key} must not repeat fallback`).not.toContain(
            'If those tools are missing from your tool list, report with'
          )
        }
      }
    }
  })

  it('mentions only carded TOOL_ENTRANCE_TOOLS (and zero Pelago-Direct-only tools) to Antigravity and Codex', async () => {
    const onSnap = await buildSnapshot(true)
    assertOnlyCardedToolsInOnSnapshot(onSnap.engines)
  })
})

// Verified-provenance owner-message reader & rule evaluator for "the owner already said so" approvals.
// Never calls any LLM; only reads verified host-typed owner messages in this chat or the topmost delegation's chat.
import { agentJournalSubmissionKey } from '../../../shared/agent-session/journal/agent-session-journal-item-key'
import type {
  AgentJournalRenderItem,
  AgentJournalSubmission
} from '../../../shared/agent-session/journal/agent-session-journal-types'
import {
  PELAGO_TERMINAL_DELEGATION_STATUSES,
  type PelagoDelegationRecord
} from '../../../shared/ztc-bots/pelago-delegation-contract'
import type { PelagoGovernancePolicy } from '../../../shared/ztc-bots/pelago-org-schema'
import { readAgentJournalTurn } from '../../../shared/agent-session/lifecycle/records/agent-session-turn-record'
import type { JournalSqlReads } from '../../native-chat/agent-session-journal/journal-sql-reads'
import { getStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import type { ReadOnlySessionMode } from '../bot-look-around-policy'
import { isRootTurnRecord, isRootUserMessage, turnMessages } from '../bot-turn-messages'
import {
  personSendsOf,
  typedInOrcaByOwner,
  typedInOrcaByPerson,
  typedOnAnotherDevice
} from '../bot-typed-in-orca'
import { isActiveAutomationTrialSession } from '../../automations/run-history/automation-run-result-registry'
import { mainSessionOf } from '../pelago-model-routing/pelago-model-subrun-slots'
import {
  matchOwnerSaidSo,
  stripQuotedAndCodeBlocks,
  type OwnerSaidSoActionRequest,
  type OwnerSaidSoApproval,
  type OwnerVerifiedMessage
} from './pelago-owner-said-so-rules'

export {
  hasNegationOrHoldOrQuestion,
  matchOwnerSaidSo,
  stripQuotedAndCodeBlocks,
  type OwnerSaidSoActionRequest,
  type OwnerSaidSoApproval,
  type OwnerSaidSoDestinationTarget,
  type OwnerSaidSoGitPushSpec,
  type OwnerVerifiedMessage
} from './pelago-owner-said-so-rules'

const MAX_OWNER_TURNS_SCAN = 20
const MAX_DELEGATION_DEPTH = 16
const MAX_MATTER_TITLE_CHARS = 80

export type OwnerSaidSoJournalReads = Pick<JournalSqlReads, 'operationWindow'> &
  Partial<Pick<JournalSqlReads, 'queue'>>

export type OwnerSaidSoDeps = {
  readJournal: (sessionId: string) => Promise<OwnerSaidSoJournalReads | null>
  findActiveDelegation?: (sessionId: string) => Promise<PelagoDelegationRecord | null>
  getDelegation?: (delegationId: string) => Promise<PelagoDelegationRecord | null>
}

export type OwnerSaidSoCheckInput = {
  sessionId: string
  turnId?: string
  governancePolicy: PelagoGovernancePolicy
  actsForOwner: boolean
  readOnlyMode?: ReadOnlySessionMode | null
  request: OwnerSaidSoActionRequest
}

function messageTextOf(item: AgentJournalRenderItem): string {
  if (item.body.kind !== 'message') {
    return ''
  }
  return item.body.blocks
    .flatMap((block) => (block.type === 'text' ? [block.text] : []))
    .join('\n')
}

function findSubmissionForItem(
  item: AgentJournalRenderItem,
  submissions: readonly AgentJournalSubmission[]
): AgentJournalSubmission | undefined {
  return submissions.find(
    (entry) =>
      entry.providerItemId === item.itemId ||
      agentJournalSubmissionKey(entry.clientMessageId) === item.itemId
  )
}

/** True ONLY when the journal proves the owner personally typed this message at the host desktop. */
async function isVerifiedOwnerMessage(
  item: AgentJournalRenderItem,
  submissions: readonly AgentJournalSubmission[],
  sends: ReturnType<typeof personSendsOf>,
  reads: OwnerSaidSoJournalReads
): Promise<boolean> {
  if (!isRootUserMessage(item) || item.body.kind !== 'message') {
    return false
  }
  const { body } = item
  if (
    body.from ||
    body.origin !== undefined ||
    body.asker ||
    body.memorySource ||
    body.automationRun ||
    body.triggeredBy ||
    (body.carriedAskers && body.carriedAskers.length > 0) ||
    typedOnAnotherDevice(item)
  ) {
    return false
  }
  if (body.typedBy?.by !== 'host') {
    return false
  }
  if (typedInOrcaByOwner(item, sends)) {
    return true
  }
  const sent = findSubmissionForItem(item, submissions)
  if (!sent?.queuedMessageId || !reads.queue) {
    return false
  }
  try {
    const read = await reads.queue({
      kind: 'get',
      messageId: sent.queuedMessageId,
      facts: { reopenFloor: null }
    })
    const card = read.kind === 'get' ? read.card : null
    return (
      card?.unattended !== true &&
      card?.body.from === undefined &&
      card?.body.typedBy?.by === 'host' &&
      typedInOrcaByPerson(item, () => true)
    )
  } catch {
    return false
  }
}

async function readSessionOwnerMessages(
  sessionId: string,
  deps: OwnerSaidSoDeps,
  options: { turnId?: string; beforeOrAtMs?: number } = {}
): Promise<OwnerVerifiedMessage[]> {
  const reads = await deps.readJournal(sessionId).catch(() => null)
  if (!reads) {
    return []
  }
  let snapshot: Awaited<ReturnType<OwnerSaidSoJournalReads['operationWindow']>>['snapshot']
  try {
    const win = await reads.operationWindow({ latestTurns: MAX_OWNER_TURNS_SCAN, turnShape: true })
    snapshot = win.snapshot
  } catch {
    return []
  }
  const sends = personSendsOf(snapshot.submissions)
  let candidateItems: AgentJournalRenderItem[] = []
  if (options.turnId) {
    const targetTurn = snapshot.items.find(
      (item) =>
        isRootTurnRecord(item) && readAgentJournalTurn(item.body)?.turnId === options.turnId
    )
    if (!targetTurn) {
      // Never borrow an earlier turn's owner message when the current turn record is absent.
      return []
    }
    candidateItems = turnMessages(snapshot.items, snapshot.submissions, [targetTurn])[0] ?? []
  } else {
    const userItems = snapshot.items.filter(
      (item) =>
        isRootUserMessage(item) &&
        item.body.kind === 'message' &&
        !item.body.memorySource &&
        (options.beforeOrAtMs === undefined || item.observedAt <= options.beforeOrAtMs)
    )
    const last = userItems.at(-1)
    if (last) {
      candidateItems = [last]
    }
  }
  const verified: OwnerVerifiedMessage[] = []
  for (const item of candidateItems) {
    if (!(await isVerifiedOwnerMessage(item, snapshot.submissions, sends, reads))) {
      continue
    }
    const text = messageTextOf(item).trim()
    if (!text) {
      continue
    }
    verified.push({
      messageId: item.itemId,
      sessionId,
      text,
      observedAt: item.observedAt
    })
  }
  return verified
}

async function findTopmostDelegation(
  sessionId: string,
  deps: OwnerSaidSoDeps
): Promise<PelagoDelegationRecord | null> {
  if (!deps.findActiveDelegation) {
    return null
  }
  const own = await deps.findActiveDelegation(sessionId).catch(() => null)
  if (!own) {
    return null
  }
  let current = own
  for (let depth = 0; depth < MAX_DELEGATION_DEPTH && current.parentDelegationId && deps.getDelegation; depth += 1) {
    const parent = await deps.getDelegation(current.parentDelegationId).catch(() => null)
    if (!parent || PELAGO_TERMINAL_DELEGATION_STATUSES.includes(parent.status)) {
      break
    }
    current = parent
  }
  return current
}

/** Collects verified owner messages for this matter (current chat turn, plus topmost delegation's issuing chat if delegated). */
export async function collectVerifiedOwnerMessagesForMatter(
  sessionId: string,
  deps: OwnerSaidSoDeps,
  turnId?: string
): Promise<OwnerVerifiedMessage[]> {
  const mainSessionId = mainSessionOf(sessionId)
  const [ownMsgs, topmost] = await Promise.all([
    readSessionOwnerMessages(mainSessionId, deps, { turnId }),
    findTopmostDelegation(mainSessionId, deps)
  ])
  const issuerSessionId = topmost?.issuerSessionId?.trim() || null
  if (!issuerSessionId || issuerSessionId === mainSessionId) {
    return ownMsgs
  }
  const topMsgs = await readSessionOwnerMessages(issuerSessionId, deps, {
    beforeOrAtMs: topmost?.createdAt ? topmost.createdAt + 5_000 : undefined
  })
  // Topmost issuer messages come first (older), direct messages in this chat come last (newer, can override).
  return [...topMsgs, ...ownMsgs]
}

/** Reads the opening line of the owner's latest verified message in `sessionId` for the approval sheet's "For" line. */
export async function readLatestOwnerMatterTitle(
  sessionId: string,
  deps: OwnerSaidSoDeps
): Promise<string | null> {
  const mainSessionId = mainSessionOf(sessionId)
  const msgs = await readSessionOwnerMessages(mainSessionId, deps)
  const latest = msgs.at(-1)
  if (!latest) {
    return null
  }
  const cleaned = stripQuotedAndCodeBlocks(latest.text)
    .split(/\r?\n/)
    .map((line) => line.replace(/^#+\s*/, '').trim())
    .find((line) => line.length > 0)
  if (!cleaned) {
    return null
  }
  return cleaned.length > MAX_MATTER_TITLE_CHARS
    ? `${cleaned.slice(0, MAX_MATTER_TITLE_CHARS - 1)}\u2026`
    : cleaned
}

/** Evaluates whether the owner's verified words for this matter already approved the requested boundary action. */
export async function checkOwnerSaidSo(
  input: OwnerSaidSoCheckInput,
  deps: OwnerSaidSoDeps
): Promise<OwnerSaidSoApproval | null> {
  if (
    input.governancePolicy !== 'balanced' ||
    input.actsForOwner !== true ||
    input.readOnlyMode != null
  ) {
    return null
  }
  const messages = await collectVerifiedOwnerMessagesForMatter(input.sessionId, deps, input.turnId)
  if (messages.length === 0) {
    return null
  }
  return matchOwnerSaidSo(messages, input.request)
}

function runtimeOwnerSaidSoDeps(runtime: OrcaRuntimeService): OwnerSaidSoDeps {
  return {
    readJournal: async (sid) => {
      const host = getStructuredAgentSessionHost()
      return host ? host.journalReads(sid) : null
    },
    findActiveDelegation: (sid) =>
      runtime.pelagoOrg.findActiveDelegationForSession(sid).catch(() => null),
    getDelegation: (delegationId) =>
      runtime.pelagoOrg.store().getDelegation(delegationId).catch(() => null)
  }
}

export function checkRuntimeOwnerSaidSo(
  runtime: OrcaRuntimeService,
  input: OwnerSaidSoCheckInput
): Promise<OwnerSaidSoApproval | null> {
  if (isActiveAutomationTrialSession(input.sessionId)) {
    return Promise.resolve(null)
  }
  return checkOwnerSaidSo(input, runtimeOwnerSaidSoDeps(runtime))
}

export function readRuntimeOwnerMatterTitle(
  runtime: OrcaRuntimeService,
  sessionId: string
): Promise<string | null> {
  return readLatestOwnerMatterTitle(sessionId, runtimeOwnerSaidSoDeps(runtime))
}

// Upward review escalation and owner-chat notification helpers for overdue submitted delegations.
import type { Bot } from '../../../shared/bot-types'
import { englishTranslate } from '../../../shared/i18n/english-translate'
import type {
  PelagoDelegationRecord,
  PelagoDelegationReviewWatchState
} from '../../../shared/ztc-bots/pelago-delegation-contract'
import type { PelagoDepartmentRecord } from '../../../shared/ztc-bots/pelago-department-schema'
import { PELAGO_MAX_DELEGATION_DEPTH } from '../../../shared/ztc-bots/pelago-org-schema'
import { ancestorBotsOf, findChiefBot } from '../../../shared/ztc-bots/pelago-org-tree'
import { scrubDirectToolText } from '../../pelago-direct/pelago-direct-output-sanitizer'
import { getRuntimeDesktopSurface } from '../../runtime/construction/runtime-desktop-surface'
import { callsPelagoTools } from '../ztc-shared/pelago-calls-tools'
import { parseDelegationDeliverables } from './pelago-delegation-deliverables'
import { buildPelagoSuperiorWakePrompt } from './pelago-delegation-prompts'
import { targetReportsToSuperiorBot } from './pelago-delegation-batch-interim-prompt'
import type { PelagoSupervisorDeps } from './pelago-delegation-supervisor-types'
import {
  buildDelegationWakeMessageId,
  sendDelegationWakeWithExternalTaint
} from './pelago-delegation-wake-guard'
import { resolveLiveHashesForDelegationWake } from './pelago-deliverable-checks-flow'
import type { PelagoOrgRemote } from './pelago-org-ops'

const OWNER_NOTE_KEY = 'ztc.org.reviewOverdueOwnerNote'
const OWNER_NOTE_EN =
  '{{assignee}} handed in "{{title}}", and {{superior}} still has not checked it. Please step in and review it.'
const OWNER_UNAVAILABLE_KEY = 'ztc.org.reviewOverdueOwnerNoteUnavailable'
const OWNER_UNAVAILABLE_EN =
  '{{assignee}} handed in "{{title}}", and {{superior}} is unavailable to review it. Please step in and review it.'

function translateOwnerNote(
  key: string,
  english: string,
  values: Record<string, string>
): string {
  const translate = getRuntimeDesktopSurface().translateNotification
  return translate ? translate(key, english, values) : englishTranslate(key, english, values)
}

function deliverablePathsOf(record: PelagoDelegationRecord): string[] {
  const { deliverablePaths, fullReportPath } = parseDelegationDeliverables(record.resultJson)
  return [...new Set([...deliverablePaths, ...(fullReportPath ? [fullReportPath] : [])])]
}

function nextActiveReviewSuperior(
  bots: readonly Bot[],
  currentBotId: string,
  assigneeBotId: string,
  notifiedSet: ReadonlySet<string>,
  departments?: readonly PelagoDepartmentRecord[]
): Bot | null {
  const currentBot = bots.find((entry) => entry.id === currentBotId) ?? null
  const ancestors = currentBot
    ? ancestorBotsOf(bots, currentBot.id, departments)
    : ancestorBotsOf(bots, assigneeBotId, departments)
  const chief = findChiefBot(bots, { activeOnly: true })
  const candidates = chief ? [...ancestors, chief] : ancestors
  for (const candidate of candidates) {
    if (
      !candidate.paused &&
      candidate.id !== currentBotId &&
      candidate.id !== assigneeBotId &&
      !notifiedSet.has(candidate.id)
    ) {
      return candidate
    }
  }
  return null
}

async function resolveOwnerChatSessionId(
  store: PelagoOrgRemote,
  bots: readonly Bot[],
  delegation: PelagoDelegationRecord,
  topSuperiorBot: Bot | null
): Promise<string | null> {
  let root = delegation
  for (let hop = 0; hop < PELAGO_MAX_DELEGATION_DEPTH + 2 && root.parentDelegationId; hop += 1) {
    const parent = await store.getDelegation(root.parentDelegationId).catch(() => null)
    if (!parent) {
      break
    }
    root = parent
  }
  const chief = findChiefBot(bots, { activeOnly: true })
  for (const candidate of [
    root.issuerSessionId,
    delegation.issuerSessionId,
    chief?.chatSessionId ?? null,
    topSuperiorBot?.chatSessionId ?? null,
    root.assigneeSessionId
  ]) {
    if (candidate?.trim()) {
      return candidate.trim()
    }
  }
  return null
}

async function notifyOwnerOfOverdueReview(
  deps: PelagoSupervisorDeps,
  delegation: PelagoDelegationRecord,
  bots: readonly Bot[],
  assigneeName: string,
  superiorName: string,
  superiorUnavailable: boolean,
  topSuperiorBot: Bot | null
): Promise<void> {
  const sessionId = await resolveOwnerChatSessionId(deps.store(), bots, delegation, topSuperiorBot)
  const vaultSecrets = deps.collectVaultSecrets
    ? await deps.collectVaultSecrets().catch(() => [])
    : []
  const scrub = (s: string) => scrubDirectToolText(s, vaultSecrets)
  const files = deliverablePathsOf(delegation).map(scrub)
  const headline = translateOwnerNote(
    superiorUnavailable ? OWNER_UNAVAILABLE_KEY : OWNER_NOTE_KEY,
    superiorUnavailable ? OWNER_UNAVAILABLE_EN : OWNER_NOTE_EN,
    {
      assignee: scrub(assigneeName),
      title: scrub(delegation.title),
      superior: scrub(superiorName)
    }
  )
  const text = files.length > 0 ? `${headline}\n${files.join('\n')}` : headline
  await deps.notifyOwnerChat?.({
    sessionId,
    delegation,
    assigneeName,
    superiorName,
    superiorUnavailable,
    deliverablePaths: files,
    text
  })
}

export async function escalateReviewToSuperiorOrOwner(args: {
  deps: PelagoSupervisorDeps
  fresh: PelagoDelegationRecord
  now: number
  bots: readonly Bot[]
  departments: readonly PelagoDepartmentRecord[] | undefined
  currentTargetId: string
  currentBot: Bot | null
  assigneeName: string
  notifiedSet: Set<string>
  superiorUnavailable: boolean
  elapsedMin: number
}): Promise<boolean> {
  const {
    deps,
    fresh,
    now,
    bots,
    departments,
    currentTargetId,
    currentBot,
    assigneeName,
    notifiedSet,
    superiorUnavailable,
    elapsedMin
  } = args
  const store = deps.store()
  notifiedSet.add(currentTargetId)
  const prevName = currentBot?.name ?? currentTargetId
  const nextSuperior = nextActiveReviewSuperior(
    bots,
    currentTargetId,
    fresh.assigneeBotId,
    notifiedSet,
    departments
  )
  if (nextSuperior) {
    const nextWatch: PelagoDelegationReviewWatchState = {
      currentTarget: nextSuperior.id,
      lastNotifiedAt: now,
      stage: 'escalated',
      notifiedTargets: [...notifiedSet, nextSuperior.id]
    }
    const claimed = await store.updateDelegation(
      fresh.delegationId,
      { reviewWatchJson: JSON.stringify(nextWatch), lastActivityAt: fresh.lastActivityAt },
      now,
      ['submitted']
    )
    if (!claimed) {
      return false
    }
    const summaryTail = claimed.summary?.trim() ? `\n\nSummary:\n${claimed.summary.trim()}` : ''
    const detail = superiorUnavailable
      ? `${assigneeName} submitted this work, and ${prevName} is unavailable (paused or removed) to review it.${summaryTail}`
      : `${assigneeName} submitted this work ${elapsedMin} minutes ago, and ${prevName} still has not reviewed it after a reminder.${summaryTail}`
    const messageId = buildDelegationWakeMessageId(claimed, 'review_escalated', now, nextSuperior.id)
    const parentDel = claimed.parentDelegationId
      ? await store.getDelegation(claimed.parentDelegationId).catch(() => null)
      : null
    const liveHashes = await resolveLiveHashesForDelegationWake(claimed)
    const prompt = buildPelagoSuperiorWakePrompt(claimed, assigneeName, 'review_escalated', detail, {
      useNativeCollabTools: callsPelagoTools(nextSuperior.agent, nextSuperior.chatSessionId),
      hasSuperior: targetReportsToSuperiorBot(bots, nextSuperior, departments, parentDel),
      liveHashes
    })
    await sendDelegationWakeWithExternalTaint(
      deps,
      nextSuperior,
      null,
      prompt,
      { messageId },
      [claimed]
    )
    await deps.emitEvent({
      type: 'delegation.review_escalated',
      source: 'pelago-watchdog',
      subject: claimed.delegationId,
      actorBotId: nextSuperior.id,
      payload: {
        delegationId: claimed.delegationId,
        previousSuperiorBotId: currentTargetId,
        escalatedToBotId: nextSuperior.id,
        superiorUnavailable
      },
      result: { ok: true, status: 'submitted', escalatedTo: nextSuperior.id }
    })
    return true
  }

  const ownerWatch: PelagoDelegationReviewWatchState = {
    currentTarget: 'owner',
    lastNotifiedAt: now,
    stage: 'owner_notified',
    notifiedTargets: [...notifiedSet, 'owner']
  }
  const claimed = await store.updateDelegation(
    fresh.delegationId,
    { reviewWatchJson: JSON.stringify(ownerWatch), lastActivityAt: fresh.lastActivityAt },
    now,
    ['submitted']
  )
  if (!claimed) {
    return false
  }
  await notifyOwnerOfOverdueReview(
    deps,
    claimed,
    bots,
    assigneeName,
    prevName,
    superiorUnavailable,
    currentBot
  )
  await deps.emitEvent({
    type: 'delegation.review_escalated',
    source: 'pelago-watchdog',
    subject: claimed.delegationId,
    payload: {
      delegationId: claimed.delegationId,
      previousSuperiorBotId: currentTargetId,
      escalatedToOwner: true,
      superiorUnavailable
    },
    result: { ok: true, status: 'submitted', escalatedTo: 'owner' }
  })
  return true
}

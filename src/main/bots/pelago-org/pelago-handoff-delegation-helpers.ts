// Pure target resolution, title/feedback derivation, and receipt builders for promoted subordinate handoffs.
import type { Bot } from '../../../shared/bot-types'
import { clipAtWord } from '../../../shared/text/surrogate-safe-text-slice'
import type {
  PelagoDelegationRecord,
  PelagoDelegationSharedFile,
  PelagoDelegationSkippedSharedFile
} from '../../../shared/ztc-bots/pelago-delegation-contract'
import type { PelagoDepartmentRecord } from '../../../shared/ztc-bots/pelago-department-schema'
import { normalizeBotOrg } from '../../../shared/ztc-bots/pelago-org-tree'
import type { PelagoOrgRemote } from './pelago-org-ops'

const MAX_EXPLICIT_TITLE_CHARS = 160
const MAX_DERIVED_TITLE_CHARS = 120
const MAX_REWORK_FEEDBACK_CHARS = 8_000
// ASCII-safe escapes so headless `orcad` bundles stay pure ASCII.
const SENTENCE_END_RE = /[\u3002\uff01\uff1f!?]|\.(?=\s|$)/

export type UniqueBotTargetResolution<B extends Pick<Bot, 'id' | 'name'>> =
  | { kind: 'found'; bot: B }
  | { kind: 'not_found'; selector: string }
  | { kind: 'ambiguous'; selector: string; matches: B[] }

export type SubordinateHandoffOutcome =
  | {
      kind: 'dispatched'
      delegation: PelagoDelegationRecord
      targetBot: Bot
      message: string
    }
  | {
      kind: 'rework_requested'
      delegation: PelagoDelegationRecord
      targetBot: Bot
      message: string
    }
  | {
      /** `under_way`: they are at work on something for this chat, which the message may be about. */
      kind: 'ambiguous_rework' | 'under_way'
      candidates: PelagoDelegationRecord[]
      targetBot: Bot
      message: string
    }

export type HandoffDelegationReceipt = {
  ok: boolean
  promotedToDelegation: true
  handoffAction: SubordinateHandoffOutcome['kind']
  delegationId?: string
  status?: PelagoDelegationRecord['status']
  revisionCount?: number
  parentDelegationId?: string | null
  assigneeBotId: string
  assigneeBotName: string
  delegation?: {
    delegationId: string
    title: string
    status: PelagoDelegationRecord['status']
    assigneeBotId: string
    assigneeBotName: string
    parentDelegationId: string | null
    notifyPolicy?: PelagoDelegationRecord['notifyPolicy']
    revisionCount?: number
  }
  candidates?: {
    delegationId: string
    title: string
    status: PelagoDelegationRecord['status']
    settledAt: number | null
  }[]
  sharedFiles?: PelagoDelegationSharedFile[]
  skippedSharedFiles?: PelagoDelegationSkippedSharedFile[]
  /** Empty, so an older CLI that knows only sent mail still prints `next`. */
  messages: []
  recipients: 0
  next: string
}

export function normalizeBotTargetSelector(raw: string): string {
  return raw.trim().replace(/^@+/, '').replace(/^bot:/i, '').trim()
}

/** Resolves a bot by exact ID first, else unique case-insensitive name; never guesses on duplicate names. */
export function resolveUniqueBotTarget<B extends Pick<Bot, 'id' | 'name'>>(
  bots: readonly B[],
  selector: string
): UniqueBotTargetResolution<B> {
  const cleaned = selector.trim()
  if (!cleaned) {
    return { kind: 'not_found', selector: cleaned }
  }
  const byId = bots.find((bot) => bot.id === cleaned)
  if (byId) {
    return { kind: 'found', bot: byId }
  }
  const lower = cleaned.toLowerCase()
  const matches = bots.filter((bot) => bot.name.trim().toLowerCase() === lower)
  if (matches.length === 1) {
    return { kind: 'found', bot: matches[0]! }
  }
  if (matches.length > 1) {
    return { kind: 'ambiguous', selector: cleaned, matches }
  }
  return { kind: 'not_found', selector: cleaned }
}

export function formatAmbiguousBotTargetError(
  selector: string,
  matches: readonly Bot[],
  departments?: readonly PelagoDepartmentRecord[]
): string {
  const deptById = new Map((departments ?? []).map((d) => [d.deptId, d.name]))
  const choices = matches
    .map((bot) => {
      const org = normalizeBotOrg(bot)
      const dept = (org.departmentId ? deptById.get(org.departmentId) : null) ?? org.department
      const meta = [org.title ?? (org.role !== 'member' ? org.role : null), dept]
        .filter(Boolean)
        .join(', ')
      return `${bot.name} (id: bot:${bot.id}${meta ? `, ${meta}` : ''})`
    })
    .join('; ')
  const exampleId = matches[0]?.id ?? '<id>'
  return `More than one employee is named "${selector}": ${choices}. Specify the exact employee ID (for example, bot:${exampleId}) instead.`
}

/** Uses explicit subject when provided, otherwise extracts and clips the first sentence of the body. */
export function deriveHandoffDelegationTitle(
  subject: string | undefined,
  body: string | undefined
): string {
  const explicit = subject?.replace(/\s+/g, ' ').trim()
  if (explicit) {
    return clipAtWord(explicit, MAX_EXPLICIT_TITLE_CHARS)
  }
  const trimmedBody = body?.trim() ?? ''
  if (!trimmedBody) {
    return 'Handed-off task'
  }
  const firstLine = trimmedBody.split(/\r?\n/, 1)[0]?.trim() ?? ''
  const sentenceMatch = SENTENCE_END_RE.exec(firstLine)
  const firstSentence = sentenceMatch
    ? firstLine.slice(0, sentenceMatch.index + sentenceMatch[0].length)
    : firstLine
  const normalized = firstSentence.replace(/\s+/g, ' ').trim()
  return normalized ? clipAtWord(normalized, MAX_DERIVED_TITLE_CHARS) : 'Handed-off task'
}

export function buildHandoffReworkFeedback(
  subject: string | undefined,
  body: string | undefined
): string {
  const cleanSubject = subject?.trim() ?? ''
  const cleanBody = body?.trim() ?? ''
  const combined =
    cleanSubject &&
    cleanBody &&
    cleanBody !== cleanSubject &&
    !cleanBody.startsWith(cleanSubject)
      ? `${cleanSubject}\n\n${cleanBody}`
      : cleanBody || cleanSubject || 'Rework requested.'
  return combined.slice(0, MAX_REWORK_FEEDBACK_CHARS)
}

const LATEST_TAKES_A_REPORT: ReadonlySet<PelagoDelegationRecord['status']> = new Set([
  'submitted',
  'accepted',
  'canceled'
])

/** The active delegation bound to `sessionId`, else its last one: a report handed in again corrects it while nobody has
 *  accepted it, and is told what to do instead once somebody has. */
export async function findReportableDelegationBySession(
  store: Pick<PelagoOrgRemote, 'findActiveDelegationBySession' | 'findLatestDelegationBySession'>,
  sessionId: string,
  callerBotId?: string | null
): Promise<PelagoDelegationRecord | null> {
  const active = await store.findActiveDelegationBySession(sessionId)
  if (active) {
    return active
  }
  const latest = await store.findLatestDelegationBySession(sessionId)
  if (
    latest &&
    LATEST_TAKES_A_REPORT.has(latest.status) &&
    (!callerBotId || latest.assigneeBotId === callerBotId)
  ) {
    return latest
  }
  return null
}

export function formatPeerHandoffNonSubordinateNote(targetName: string): string {
  return `${targetName} is not your subordinate, so this was sent as a peer handoff message and needs ${targetName} to accept it.`
}

export function buildHandoffDelegationReceipt(
  outcome: SubordinateHandoffOutcome
): HandoffDelegationReceipt {
  if ('candidates' in outcome) {
    return {
      ok: false,
      promotedToDelegation: true,
      handoffAction: outcome.kind,
      assigneeBotId: outcome.targetBot.id,
      assigneeBotName: outcome.targetBot.name,
      candidates: outcome.candidates.map((d) => ({
        delegationId: d.delegationId,
        title: d.title,
        status: d.status,
        settledAt: d.settledAt
      })),
      messages: [],
      recipients: 0,
      next: outcome.message
    }
  }
  const { delegation, targetBot } = outcome
  return {
    ok: true,
    promotedToDelegation: true,
    handoffAction: outcome.kind,
    delegationId: delegation.delegationId,
    status: delegation.status,
    ...(outcome.kind === 'rework_requested' ? { revisionCount: delegation.revisionCount } : {}),
    parentDelegationId: delegation.parentDelegationId,
    assigneeBotId: targetBot.id,
    assigneeBotName: targetBot.name,
    delegation: {
      delegationId: delegation.delegationId,
      title: delegation.title,
      status: delegation.status,
      assigneeBotId: targetBot.id,
      assigneeBotName: targetBot.name,
      parentDelegationId: delegation.parentDelegationId,
      ...(outcome.kind === 'dispatched'
        ? { notifyPolicy: delegation.notifyPolicy }
        : { revisionCount: delegation.revisionCount })
    },
    ...(delegation.sharedFiles?.length ? { sharedFiles: delegation.sharedFiles } : {}),
    ...(delegation.skippedSharedFiles?.length
      ? { skippedSharedFiles: delegation.skippedSharedFiles }
      : {}),
    messages: [],
    recipients: 0,
    next: outcome.message
  }
}

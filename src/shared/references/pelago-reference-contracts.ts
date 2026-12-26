// Shared DTOs and <=600-char pointer card formatter for Pelago References & Thread Briefs.
import {
  PELAGO_REFERENCE_POINTER_CARD_MAX_CHARS,
  type PelagoReferenceKind
} from './pelago-reference-kinds'

export * from './pelago-reference-rpc-params'

export type PelagoReferenceCandidate = {
  readonly uri: string
  readonly kind: PelagoReferenceKind
  readonly id: string
  readonly title: string
  readonly subtitle?: string
  readonly score?: number
  readonly meta?: Readonly<Record<string, unknown>>
}

export type PelagoResolvedReference = {
  readonly uri: string
  readonly kind: PelagoReferenceKind
  readonly id: string
  readonly exists: boolean
  readonly denied?: boolean
  readonly title: string
  readonly subtitle?: string
  readonly summary: string
  /** Strictly `<= 600` chars compact pointer card safe to inject into turn context. */
  readonly pointerCard: string
  /** Populated ONLY when resolved with `full: true` after permission & DLP checks. */
  readonly body?: string
  readonly truncated?: boolean
  readonly meta?: Readonly<Record<string, unknown>>
  readonly updatedAt?: number
}

export type PelagoScratchKind = 'text' | 'file' | 'web' | 'image'

export type PelagoScratchPayload = {
  text?: string
  url?: string
  title?: string
  fileUri?: string
  filename?: string
  mediaType?: string
}

export type PelagoScratchReference = {
  readonly id: string
  readonly uri: string
  readonly kind: PelagoScratchKind
  readonly label: string
  readonly payload: PelagoScratchPayload
  readonly sessionId: string | null
  readonly workspaceId: string | null
  readonly createdAt: number
  readonly expiresAt: number | null
  readonly expiredAt: number | null
  readonly remindedAt: number | null
  readonly citedAt: number | null
  readonly citedInSessionId: string | null
  readonly promotedUri: string | null
}

export type PelagoTemporalState = 'completed' | 'in-progress' | 'planned' | 'unconfirmed' | 'cited'

export type PelagoTemporalIndexEntry = {
  readonly id: string
  readonly referenceUri: string
  readonly sessionId: string
  readonly messageId: string
  readonly sourceHash: string
  readonly excerptQuote: string
  readonly eventDate: string | null
  readonly dueDate: string | null
  readonly completedDate: string | null
  readonly state: PelagoTemporalState
  readonly recordedAt: number
  readonly sourceSentAt: number
  readonly verifiedVerbatim: boolean
}

export type PelagoThreadBriefQuotedItem = {
  readonly text: string
  readonly quote: string
}

export type PelagoThreadBriefRevision = {
  readonly at: number
  readonly feedback: string
}

export type PelagoThreadBrief = {
  readonly threadId: string
  readonly topic: string
  readonly goal: string
  readonly objects: readonly string[]
  readonly decisions: readonly PelagoThreadBriefQuotedItem[]
  readonly openItems: readonly PelagoThreadBriefQuotedItem[]
  readonly evidenceSignature: string
  readonly materialLen: number
  readonly userTurns: number
  readonly modelUsed: string | null
  readonly mode: 'llm' | 'deterministic'
  readonly revisions: readonly PelagoThreadBriefRevision[]
  readonly dismissedAt: number | null
  readonly createdAt: number
  readonly updatedAt: number
}

export type PelagoTopicProposalStatus = 'open' | 'dismissed' | 'accepted'

export type PelagoTopicProposal = {
  readonly proposalId: string
  readonly kind: 'cluster' | 'link'
  readonly name: string
  readonly summary: string
  readonly focus: string
  readonly threadIds: readonly string[]
  readonly decisions: readonly string[]
  readonly reason: string
  readonly evidenceSignature: string
  readonly status: PelagoTopicProposalStatus
  readonly revisions: readonly PelagoThreadBriefRevision[]
  readonly createdAt: number
  readonly updatedAt: number
}

export type PelagoThreadBriefConfig = {
  readonly enabled: boolean
  readonly minUserTurns: number
  readonly minNewChars: number
  readonly clusterThreads: number
  readonly clusterSpreadDays: number
}

function singleLine(raw: string | undefined): string {
  return (raw ?? '').replace(/\s+/g, ' ').trim()
}

function clampChars(text: string, maxChars: number): string {
  if (maxChars <= 0) {
    return ''
  }
  if (text.length <= maxChars) {
    return text
  }
  if (maxChars === 1) {
    return '\u2026'
  }
  return `${text.slice(0, maxChars - 1).trimEnd()}\u2026`
}

/**
 * Formats a compact, token-saving pointer card guaranteed to stay `<= 600` characters
 * (URI, title, kind, key metadata, trimmed summary, and on-demand `--full` expansion hint).
 */
export function formatPelagoReferencePointerCard(input: {
  uri: string
  kind: PelagoReferenceKind
  title: string
  subtitle?: string
  summary?: string
  exists: boolean
  denied?: boolean
  label?: string
  maxChars?: number
}): string {
  const limit = Math.min(
    PELAGO_REFERENCE_POINTER_CARD_MAX_CHARS,
    Math.max(80, Math.floor(input.maxChars ?? PELAGO_REFERENCE_POINTER_CARD_MAX_CHARS))
  )
  const statusTag = input.denied ? ' [DENIED]' : input.exists ? '' : ' [MISSING]'
  const displayLabel = singleLine(input.label || input.title) || input.uri
  const titleLine = singleLine(input.title)
  const head = `@${clampChars(displayLabel, 64)} -> ${input.uri} [${input.kind}]${statusTag}`
  const hint =
    input.exists && !input.denied
      ? `Expand: resolve_reference(uri="${input.uri}", full=true)`
      : ''
  const metaParts: string[] = []
  if (titleLine && titleLine !== displayLabel) {
    metaParts.push(`title: ${clampChars(titleLine, 80)}`)
  }
  const sub = singleLine(input.subtitle)
  if (sub) {
    metaParts.push(clampChars(sub, 120))
  }
  const metaLine = metaParts.length > 0 ? `  ${metaParts.join(' | ')}` : ''
  const fixedLines = [head, ...(metaLine ? [metaLine] : []), ...(hint ? [`  ${hint}`] : [])]
  const fixedText = fixedLines.join('\n')
  if (fixedText.length >= limit) {
    return clampChars(fixedText, limit)
  }
  const rawSummary = singleLine(input.summary)
  if (!rawSummary) {
    return fixedText
  }
  const remaining = limit - fixedText.length - 3
  if (remaining < 12) {
    return fixedText
  }
  const summaryLine = `  ${clampChars(rawSummary, remaining)}`
  const assembled = [
    head,
    ...(metaLine ? [metaLine] : []),
    summaryLine,
    ...(hint ? [`  ${hint}`] : [])
  ].join('\n')
  return assembled.length <= limit ? assembled : clampChars(assembled, limit)
}

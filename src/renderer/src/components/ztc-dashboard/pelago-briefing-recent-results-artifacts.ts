// Standalone-artifact turn-grouping & row builders for Briefing Home "Yesterday to Today".
import type { Translate } from '@/i18n/use-translate'
import { basenameOfFilePath } from '@/lib/safe-deliverable-file-open'
import type { BriefingRecentStandaloneArtifact } from '../../../../shared/automations/unified-run-history'
import type { PelagoVerifiedArtifactSummary } from '../../../../shared/ztc-bots/pelago-verified-artifact-contract'
import {
  normalizeFilePathKey,
  type BriefingRecentDeliverable,
  type BriefingRecentResultRow
} from './pelago-briefing-recent-results-helpers'

const FALLBACK_SAME_TURN_GAP_MS = 2 * 60_000

function readFallbackTurnKey(artifact: PelagoVerifiedArtifactSummary): string | null {
  const meta = artifact.metadata
  if (!meta) {
    return null
  }
  const candidate = meta.turnId ?? meta.messageId ?? meta.clientMessageId
  return typeof candidate === 'string' && candidate.trim().length > 0 ? candidate.trim() : null
}

function groupFallbackArtifactsByTurn(
  artifacts: readonly PelagoVerifiedArtifactSummary[]
): PelagoVerifiedArtifactSummary[][] {
  const sorted = [...artifacts].sort(
    (a, b) =>
      (b.updatedAt || b.createdAt) - (a.updatedAt || a.createdAt) ||
      a.artifactId.localeCompare(b.artifactId)
  )
  const explicit = new Map<string, PelagoVerifiedArtifactSummary[]>()
  const bySession = new Map<string, PelagoVerifiedArtifactSummary[]>()
  const singles: PelagoVerifiedArtifactSummary[][] = []

  for (const art of sorted) {
    const turnKey = readFallbackTurnKey(art)
    if (turnKey) {
      const key = `${art.sessionId ?? ''}:${art.producerBotId ?? ''}:${turnKey}`
      const list = explicit.get(key)
      if (list) {
        list.push(art)
      } else {
        explicit.set(key, [art])
      }
      continue
    }
    if (art.sessionId) {
      const key = `${art.sessionId}:${art.producerBotId ?? ''}`
      const list = bySession.get(key)
      if (list) {
        list.push(art)
      } else {
        bySession.set(key, [art])
      }
      continue
    }
    singles.push([art])
  }

  const groups: PelagoVerifiedArtifactSummary[][] = [...explicit.values(), ...singles]
  for (const list of bySession.values()) {
    let current: PelagoVerifiedArtifactSummary[] = []
    let prevTs = 0
    for (const art of list) {
      const ts = art.updatedAt || art.createdAt
      if (current.length === 0 || Math.abs(prevTs - ts) <= FALLBACK_SAME_TURN_GAP_MS) {
        current.push(art)
      } else {
        groups.push(current)
        current = [art]
      }
      prevTs = ts
    }
    if (current.length > 0) {
      groups.push(current)
    }
  }
  return groups
}

export function buildServerStandaloneArtifactRows(input: {
  standaloneArtifacts: readonly BriefingRecentStandaloneArtifact[]
  seenArtifactIds: Set<string>
  inRange: (ts: number) => boolean
  formatTime: (ts: number) => string
  botNameById: ReadonlyMap<string, string>
  t: Translate
}): BriefingRecentResultRow[] {
  const rows: BriefingRecentResultRow[] = []
  for (const art of input.standaloneArtifacts) {
    if (!input.inRange(art.occurredAt) || input.seenArtifactIds.has(art.artifactId)) {
      continue
    }
    input.seenArtifactIds.add(art.artifactId)
    const deliverable: BriefingRecentDeliverable = {
      name: art.primaryFileName,
      ...(art.primaryFilePath ? { path: art.primaryFilePath } : {}),
      artifactId: art.artifactId,
      ...(art.fileCount > 1 ? { fileCount: art.fileCount } : {})
    }
    const who =
      art.botName ||
      (art.producerBotId ? input.botNameById.get(art.producerBotId) : null) ||
      art.producerBotId ||
      input.t('pelago.briefing.results.systemActor', 'Pelago')
    rows.push({
      id: art.id,
      source: 'artifact',
      title: art.title,
      who,
      occurredAt: art.occurredAt,
      timeText: input.formatTime(art.occurredAt),
      outcome: 'done',
      deliverable,
      artifact: {
        artifactId: art.artifactId,
        title: art.title,
        verification: { verdict: art.verdict }
      } as PelagoVerifiedArtifactSummary
    })
  }
  return rows
}

export function buildFallbackArtifactRows(input: {
  artifacts: readonly PelagoVerifiedArtifactSummary[]
  seenArtifactIds: Set<string>
  seenDelegationIds: ReadonlySet<string>
  seenSessionIds: ReadonlySet<string>
  seenPaths: Set<string>
  inRange: (ts: number) => boolean
  formatTime: (ts: number) => string
  botNameById: ReadonlyMap<string, string>
  t: Translate
}): { rows: BriefingRecentResultRow[]; groupCount: number } {
  const unlinked: PelagoVerifiedArtifactSummary[] = []
  for (const artifact of input.artifacts) {
    const ts = artifact.updatedAt || artifact.createdAt
    if (!input.inRange(ts) || artifact.producerKind === 'pipeline_step') {
      continue
    }
    if (input.seenArtifactIds.has(artifact.artifactId)) {
      continue
    }
    if (artifact.taskId && input.seenDelegationIds.has(artifact.taskId)) {
      continue
    }
    if (artifact.sessionId && input.seenSessionIds.has(artifact.sessionId)) {
      continue
    }
    const normalizedLabels = artifact.sourceLabels.map(normalizeFilePathKey).filter(Boolean)
    if (normalizedLabels.some((lbl) => input.seenPaths.has(lbl))) {
      continue
    }
    unlinked.push(artifact)
  }

  const groups = groupFallbackArtifactsByTurn(unlinked)
  const rows: BriefingRecentResultRow[] = []
  for (const group of groups) {
    const primary = group[0]!
    const ts = primary.updatedAt || primary.createdAt
    const distinctFiles = new Set<string>()
    let primaryLabel: string | undefined
    for (const art of group) {
      input.seenArtifactIds.add(art.artifactId)
      if (art.sourceLabels.length > 0) {
        for (const lbl of art.sourceLabels) {
          const norm = normalizeFilePathKey(lbl)
          if (norm) {
            if (!primaryLabel) {
              primaryLabel = lbl
            }
            input.seenPaths.add(norm)
            distinctFiles.add(norm)
          }
        }
      } else {
        distinctFiles.add(`art:${art.artifactId}`)
      }
    }
    const looksLikePath = Boolean(
      primaryLabel && (primaryLabel.includes('/') || primaryLabel.includes('\\'))
    )
    const deliverable: BriefingRecentDeliverable = {
      name: primaryLabel
        ? looksLikePath
          ? basenameOfFilePath(primaryLabel)
          : primaryLabel
        : primary.title,
      ...(looksLikePath && primaryLabel ? { path: primaryLabel } : {}),
      artifactId: primary.artifactId,
      ...(distinctFiles.size > 1 ? { fileCount: distinctFiles.size } : {})
    }
    const who =
      (primary.producerBotId ? input.botNameById.get(primary.producerBotId) : null) ||
      primary.producerBotId ||
      input.t('pelago.briefing.results.systemActor', 'Pelago')
    rows.push({
      id: `artifact:${primary.artifactId}`,
      source: 'artifact',
      title: primary.title,
      who,
      occurredAt: ts,
      timeText: input.formatTime(ts),
      outcome: 'done',
      deliverable,
      artifact: primary
    })
  }
  return { rows, groupCount: groups.length }
}

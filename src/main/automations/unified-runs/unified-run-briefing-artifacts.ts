// Standalone-artifact deduplication and same-turn multi-file grouping for Briefing Home.
import type { BriefingRecentStandaloneArtifact } from '../../../shared/automations/unified-run-history'
import type { PelagoVerifiedArtifactSummary } from '../../../shared/ztc-bots/pelago-verified-artifact-contract'
import { basenameOfPath, cleanUnifiedText, type TextScrubber } from './unified-run-mappers-org-events'

const SAME_TURN_GAP_MS = 2 * 60_000

export function normalizeArtifactPathKey(raw: string): string {
  return raw.trim().replace(/\\/g, '/').toLowerCase()
}

function readExplicitTurnKey(artifact: PelagoVerifiedArtifactSummary): string | null {
  const meta = artifact.metadata
  if (!meta) {
    return null
  }
  const candidate = meta.turnId ?? meta.messageId ?? meta.clientMessageId
  if (typeof candidate === 'string' && candidate.trim().length > 0) {
    return candidate.trim()
  }
  return null
}

function artifactOccurredAt(artifact: PelagoVerifiedArtifactSummary): number {
  return artifact.updatedAt || artifact.createdAt
}

function looksLikePath(label: string): boolean {
  return label.includes('/') || label.includes('\\')
}

function fileDisplayName(label: string | undefined, fallbackTitle: string): string {
  if (!label) {
    return fallbackTitle
  }
  return looksLikePath(label) ? basenameOfPath(label) : label
}

function groupArtifactsByTurn(
  artifacts: readonly PelagoVerifiedArtifactSummary[]
): PelagoVerifiedArtifactSummary[][] {
  const sorted = [...artifacts].sort(
    (a, b) => artifactOccurredAt(b) - artifactOccurredAt(a) || a.artifactId.localeCompare(b.artifactId)
  )
  const explicitGroups = new Map<string, PelagoVerifiedArtifactSummary[]>()
  const bySession = new Map<string, PelagoVerifiedArtifactSummary[]>()
  const standaloneSingles: PelagoVerifiedArtifactSummary[][] = []

  for (const artifact of sorted) {
    const turnKey = readExplicitTurnKey(artifact)
    if (turnKey) {
      const key = `${artifact.sessionId ?? ''}:${artifact.producerBotId ?? ''}:${turnKey}`
      const existing = explicitGroups.get(key)
      if (existing) {
        existing.push(artifact)
      } else {
        explicitGroups.set(key, [artifact])
      }
      continue
    }
    if (artifact.sessionId) {
      const key = `${artifact.sessionId}:${artifact.producerBotId ?? ''}`
      const existing = bySession.get(key)
      if (existing) {
        existing.push(artifact)
      } else {
        bySession.set(key, [artifact])
      }
      continue
    }
    standaloneSingles.push([artifact])
  }

  const groups: PelagoVerifiedArtifactSummary[][] = [...explicitGroups.values(), ...standaloneSingles]
  for (const list of bySession.values()) {
    let current: PelagoVerifiedArtifactSummary[] = []
    let prevTs = 0
    for (const item of list) {
      const ts = artifactOccurredAt(item)
      if (current.length === 0 || Math.abs(prevTs - ts) <= SAME_TURN_GAP_MS) {
        current.push(item)
      } else {
        groups.push(current)
        current = [item]
      }
      prevTs = ts
    }
    if (current.length > 0) {
      groups.push(current)
    }
  }

  groups.sort(
    (a, b) =>
      artifactOccurredAt(b[0]!) - artifactOccurredAt(a[0]!) ||
      a[0]!.artifactId.localeCompare(b[0]!.artifactId)
  )
  return groups
}

/**
 * Keeps only artifacts that genuinely do not belong to any counted run, delegation, or workflow,
 * and collapses multiple files produced in the same conversation turn into one item.
 */
export function buildBriefingStandaloneArtifacts(input: {
  artifacts: readonly PelagoVerifiedArtifactSummary[]
  linkedArtifactIds: ReadonlySet<string>
  linkedTaskIds: ReadonlySet<string>
  linkedContextIds: ReadonlySet<string>
  linkedSessionIds: ReadonlySet<string>
  linkedPaths: ReadonlySet<string>
  botNameById: ReadonlyMap<string, string>
  scrub: TextScrubber
  canSeeSecrets: boolean
}): BriefingRecentStandaloneArtifact[] {
  const unlinked: PelagoVerifiedArtifactSummary[] = []
  for (const artifact of input.artifacts) {
    if (artifact.producerKind === 'pipeline_step') {
      continue
    }
    if (input.linkedArtifactIds.has(artifact.artifactId)) {
      continue
    }
    if (artifact.taskId && input.linkedTaskIds.has(artifact.taskId)) {
      continue
    }
    if (artifact.contextId && input.linkedContextIds.has(artifact.contextId)) {
      continue
    }
    if (artifact.sessionId && input.linkedSessionIds.has(artifact.sessionId)) {
      continue
    }
    const labels = artifact.sourceLabels.map(normalizeArtifactPathKey).filter(Boolean)
    if (labels.some((label) => input.linkedPaths.has(label))) {
      continue
    }
    unlinked.push(artifact)
  }

  const groups = groupArtifactsByTurn(unlinked)
  return groups.map((group) => {
    const primary = group[0]!
    const distinctFiles = new Set<string>()
    let primaryLabel: string | undefined
    for (const art of group) {
      if (art.sourceLabels.length > 0) {
        for (const label of art.sourceLabels) {
          const trimmed = label.trim()
          if (trimmed) {
            if (!primaryLabel) {
              primaryLabel = trimmed
            }
            distinctFiles.add(normalizeArtifactPathKey(trimmed))
          }
        }
      } else {
        distinctFiles.add(`art:${art.artifactId}`)
      }
    }
    const scrubbedTitle = cleanUnifiedText(primary.title, input.scrub) || primary.artifactId
    const primaryFileName =
      cleanUnifiedText(fileDisplayName(primaryLabel, scrubbedTitle), input.scrub) || scrubbedTitle
    const primaryFilePath =
      primaryLabel && looksLikePath(primaryLabel) && input.canSeeSecrets
        ? input.scrub(primaryLabel)
        : undefined
    const rawBotName = primary.producerBotId
      ? (input.botNameById.get(primary.producerBotId) ?? primary.producerBotId)
      : null
    return {
      id: `artifact:${primary.artifactId}`,
      artifactId: primary.artifactId,
      title: scrubbedTitle,
      producerBotId: primary.producerBotId,
      botName: rawBotName ? cleanUnifiedText(rawBotName, input.scrub) : null,
      occurredAt: artifactOccurredAt(primary),
      primaryFileName,
      ...(primaryFilePath ? { primaryFilePath } : {}),
      fileCount: Math.max(1, distinctFiles.size),
      verdict: primary.verification.verdict
    }
  })
}

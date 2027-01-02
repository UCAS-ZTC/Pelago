// Collapsible before/after staged write diff preview for pending subordinate approval proposals.
import { useState } from 'react'
import { ChevronDown, ChevronUp, FileDiff } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import type { PelagoGovernanceProposalRecord } from '../../../../shared/ztc-bots/pelago-governance-contract'
import type { PelagoStagedArtifactKind } from '../../../../shared/ztc-bots/pelago-subordinate-rw-contract'
import { parseGovernanceJsonObject } from './pelago-governance-detail-format'
import { labelGovernanceAction } from './pelago-governance-format'

export type StagedWriteDiffItem = {
  artifactKind: PelagoStagedArtifactKind
  targetLabel: string
  beforeContent: string
  afterContent: string
  baseSha256: string | null
  diffSummary: string | null
  diffPreview: string | null
}

function isArtifactKind(value: unknown): value is PelagoStagedArtifactKind {
  return (
    value === 'soul' ||
    value === 'description' ||
    value === 'private_memory' ||
    value === 'private_skill' ||
    value === 'shared_skill'
  )
}

function normalizeDiffEntry(raw: Record<string, unknown>): StagedWriteDiffItem | null {
  if (typeof raw.beforeContent !== 'string' || typeof raw.afterContent !== 'string') {
    return null
  }
  const artifactKind: PelagoStagedArtifactKind = isArtifactKind(raw.artifactKind)
    ? raw.artifactKind
    : 'soul'
  const targetLabel =
    typeof raw.targetLabel === 'string' && raw.targetLabel.trim()
      ? raw.targetLabel.trim()
      : artifactKind === 'soul'
        ? 'SOUL.md'
        : artifactKind === 'description'
          ? 'description'
          : artifactKind === 'private_skill'
            ? 'SKILL.md'
            : 'MEMORY.md'
  return {
    artifactKind,
    targetLabel,
    beforeContent: raw.beforeContent,
    afterContent: raw.afterContent,
    baseSha256: typeof raw.baseSha256 === 'string' ? raw.baseSha256 : null,
    diffSummary: typeof raw.diffSummary === 'string' ? raw.diffSummary : null,
    diffPreview: typeof raw.diffPreview === 'string' ? raw.diffPreview : null
  }
}

/** Extracts staged before/after artifacts from a pending governance proposal payload. */
export function extractStagedWritePreview(
  proposal: Pick<PelagoGovernanceProposalRecord, 'payloadJson'>
): StagedWriteDiffItem[] {
  const payload = parseGovernanceJsonObject(proposal.payloadJson)
  if (!payload) {
    return []
  }
  if (Array.isArray(payload.stagedArtifacts) && payload.stagedArtifacts.length > 0) {
    const items: StagedWriteDiffItem[] = []
    for (const raw of payload.stagedArtifacts) {
      if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
        const normalized = normalizeDiffEntry(raw as Record<string, unknown>)
        if (normalized) {
          items.push(normalized)
        }
      }
    }
    if (items.length > 0) {
      return items
    }
  }
  const single = normalizeDiffEntry(payload)
  return single ? [single] : []
}

function artifactKindLabel(
  kind: PelagoStagedArtifactKind,
  targetLabel: string,
  t: ReturnType<typeof useTranslate>
): string {
  if (targetLabel === '_shared/SOUL.md') {
    return labelGovernanceAction('shared_soul.set', t)
  }
  if (targetLabel === '_shared/defaults.json') {
    return labelGovernanceAction('shared_defaults.set', t)
  }
  switch (kind) {
    case 'soul':
      return t('ztc.org.proposals.artifactSoul', 'SOUL.md')
    case 'description':
      return t('ztc.org.proposals.artifactDescription', 'Description')
    case 'private_memory':
      return t('ztc.org.proposals.artifactPrivateMemory', 'Private Memory')
    case 'private_skill':
      return t('ztc.org.proposals.artifactPrivateSkill', 'Private Skill')
    case 'shared_skill':
      return t('ztc.org.proposals.artifactSharedSkill', 'Shared Skill')
  }
}

export function PelagoStagedWriteDiffPreview({
  proposal,
  compact = false
}: {
  proposal: Pick<PelagoGovernanceProposalRecord, 'proposalId' | 'payloadJson'>
  compact?: boolean
}): React.JSX.Element | null {
  const t = useTranslate()
  const [open, setOpen] = useState(false)
  const items = extractStagedWritePreview(proposal)
  if (items.length === 0) {
    return null
  }

  const summaryHint = items
    .map((entry) => entry.diffSummary ?? entry.targetLabel)
    .filter(Boolean)
    .join(' · ')

  return (
    <div
      data-pelago-staged-diff-preview={proposal.proposalId}
      className="flex min-w-0 flex-col gap-1.5 rounded-md border border-border/80 bg-background/70 px-2 py-1.5"
    >
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-1.5">
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          <FileDiff className="size-3.5 shrink-0 text-primary" aria-hidden />
          <span className="text-2xs font-medium text-foreground">
            {t(
              'ztc.org.proposals.stagedDiffHeading',
              'Staged Diff (Before -> New Version Upon Approval)'
            )}
          </span>
          {!compact && summaryHint ? (
            <span className="truncate font-mono text-3xs text-muted-foreground">{summaryHint}</span>
          ) : null}
        </div>
        <Button
          type="button"
          size="xs"
          variant="ghost"
          aria-expanded={open}
          data-pelago-staged-diff-toggle={proposal.proposalId}
          onClick={() => setOpen((prev) => !prev)}
        >
          {open ? (
            <ChevronUp className="size-3" aria-hidden />
          ) : (
            <ChevronDown className="size-3" aria-hidden />
          )}
          <span>
            {open
              ? t('ztc.org.proposals.stagedDiffHide', 'Hide Diff')
              : t('ztc.org.proposals.stagedDiffShow', 'Compare Changes')}
          </span>
        </Button>
      </div>

      {open ? (
        <div className="flex min-w-0 flex-col gap-2 border-t border-border/60 pt-1.5">
          {items.map((entry) => (
            <div
              key={`${entry.artifactKind}:${entry.targetLabel}`}
              className="flex min-w-0 flex-col gap-1.5"
            >
              <div className="flex flex-wrap items-center gap-1.5">
                <Badge variant="outline">
                  {artifactKindLabel(entry.artifactKind, entry.targetLabel, t)}
                </Badge>
                <span className="font-mono text-3xs text-foreground">{entry.targetLabel}</span>
                {entry.diffSummary ? (
                  <span className="font-mono text-3xs text-muted-foreground">
                    {entry.diffSummary}
                  </span>
                ) : null}
                {entry.baseSha256 ? (
                  <span className="font-mono text-3xs text-muted-foreground">
                    CAS:{entry.baseSha256.slice(0, 8)}
                  </span>
                ) : null}
              </div>
              <div className="grid min-w-0 grid-cols-1 gap-1.5 sm:grid-cols-2">
                <div className="flex min-w-0 flex-col gap-1 rounded-md border border-border/70 bg-muted/25 p-1.5">
                  <span className="text-3xs font-medium text-muted-foreground">
                    {t('ztc.org.proposals.stagedBeforeLabel', 'Before (Current Live)')}
                  </span>
                  <pre className="scrollbar-sleek max-h-40 overflow-x-auto overflow-y-auto whitespace-pre-wrap break-words font-mono text-3xs text-muted-foreground">
                    {entry.beforeContent.trim()
                      ? entry.beforeContent
                      : t('ztc.org.proposals.stagedEmpty', '(empty / new file)')}
                  </pre>
                </div>
                <div className="flex min-w-0 flex-col gap-1 rounded-md border border-primary/30 bg-primary/5 p-1.5">
                  <span className="text-3xs font-medium text-foreground">
                    {t(
                      'ztc.org.proposals.stagedAfterLabel',
                      'After (Activates Upon Approval)'
                    )}
                  </span>
                  <pre className="scrollbar-sleek max-h-40 overflow-x-auto overflow-y-auto whitespace-pre-wrap break-words font-mono text-3xs text-foreground">
                    {entry.afterContent.trim()
                      ? entry.afterContent
                      : t('ztc.org.proposals.stagedCleared', '(cleared)')}
                  </pre>
                </div>
              </div>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  )
}

// Compact Deliverables & Verified Evidence strip for PelagoDelegationRow (clickable artifacts + deliverable files).
import { useState } from 'react'
import {
  CheckCircle2,
  Code2,
  Copy,
  ExternalLink,
  FileCheck2,
  FileText,
  GitBranch,
  XCircle
} from 'lucide-react'
import { toast } from 'sonner'
import { PelagoVerificationBadge } from '@/components/pelago-evidence/PelagoVerificationBadge'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { handleOsFileDragStart, isLocalDraggableFilePath } from '@/lib/files/drag-out-os-file'
import {
  basenameOfFilePath,
  openLocalDeliverableOrReveal
} from '@/lib/safe-deliverable-file-open'
import { openWorktreeDiffInEngineeringMode } from '@/pelago-shell/pelago-engineering-review-jump'
import {
  parsePelagoCodeDeliverySummary,
  type PelagoCodeDeliverySummary
} from '../../../../shared/ztc-bots/pelago-code-delivery-contract'
import type {
  PelagoVerificationVerdict,
  ZtcEvidenceRef
} from '../../../../shared/ztc-bots/pelago-verified-artifact-contract'

export type ParsedDelegationUiDeliverables = {
  artifactIds: string[]
  deliverablePaths: string[]
  fullReportPath: string | null
  codeDelivery: PelagoCodeDeliverySummary | null
  codeDeliveries: PelagoCodeDeliverySummary[]
  verification?: {
    verdict: PelagoVerificationVerdict
    groundedCount: number
    totalClaims: number
  }
}

function normalizeStringList(raw: unknown): string[] {
  if (!Array.isArray(raw)) {
    return []
  }
  const seen = new Set<string>()
  const out: string[] = []
  for (const item of raw) {
    if (typeof item !== 'string') {
      continue
    }
    const trimmed = item.trim()
    if (!trimmed || seen.has(trimmed)) {
      continue
    }
    seen.add(trimmed)
    out.push(trimmed)
  }
  return out
}

function isVerdict(value: unknown): value is PelagoVerificationVerdict {
  return (
    value === 'verified' ||
    value === 'partial' ||
    value === 'ungrounded' ||
    value === 'unverified'
  )
}

export function parseDelegationUiDeliverables(
  resultJson: string | null | undefined
): ParsedDelegationUiDeliverables {
  if (!resultJson?.trim()) {
    return {
      artifactIds: [],
      deliverablePaths: [],
      fullReportPath: null,
      codeDelivery: null,
      codeDeliveries: []
    }
  }
  try {
    const parsed: unknown = JSON.parse(resultJson)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {
        artifactIds: [],
        deliverablePaths: [],
        fullReportPath: null,
        codeDelivery: null,
        codeDeliveries: []
      }
    }
    const obj = parsed as Record<string, unknown>
    const artifactIds = normalizeStringList(obj.artifactIds)
    const deliverablePaths = normalizeStringList([
      ...(Array.isArray(obj.deliverablePaths) ? obj.deliverablePaths : []),
      ...(Array.isArray(obj.files) ? obj.files : [])
    ])
    const fullReportPath =
      typeof obj.fullReportPath === 'string' && obj.fullReportPath.trim()
        ? obj.fullReportPath.trim()
        : null
    const codeDeliveries: PelagoCodeDeliverySummary[] = []
    const seenWts = new Set<string>()
    const addCode = (cd: PelagoCodeDeliverySummary | null) => {
      if (!cd || seenWts.has(cd.worktreeId) || codeDeliveries.length >= 6) {
        return
      }
      seenWts.add(cd.worktreeId)
      codeDeliveries.push(cd)
    }
    addCode(parsePelagoCodeDeliverySummary(obj.codeDelivery))
    if (Array.isArray(obj.codeDeliveries)) {
      for (const item of obj.codeDeliveries) {
        addCode(parsePelagoCodeDeliverySummary(item))
      }
    }
    const codeDelivery = codeDeliveries[0] ?? null
    let verification: ParsedDelegationUiDeliverables['verification']
    if (obj.verification && typeof obj.verification === 'object' && !Array.isArray(obj.verification)) {
      const v = obj.verification as Record<string, unknown>
      if (
        isVerdict(v.verdict) &&
        typeof v.groundedCount === 'number' &&
        typeof v.totalClaims === 'number'
      ) {
        verification = {
          verdict: v.verdict,
          groundedCount: v.groundedCount,
          totalClaims: v.totalClaims
        }
      }
    }
    return {
      artifactIds,
      deliverablePaths,
      fullReportPath,
      codeDelivery,
      codeDeliveries,
      ...(verification ? { verification } : {})
    }
  } catch {
    return {
      artifactIds: [],
      deliverablePaths: [],
      fullReportPath: null,
      codeDelivery: null,
      codeDeliveries: []
    }
  }
}

function isServerPersistedFullReportPath(filePath: string): boolean {
  const normalized = filePath.replace(/\\/g, '/').toLowerCase()
  return normalized.includes('/deliverables/delegations/') && normalized.endsWith('-report.md')
}

export function PelagoDelegationDeliverablesStrip({
  resultJson,
  assigneeBotId,
  canOpenLocalFile = false,
  onInspectArtifact
}: {
  resultJson: string | null | undefined
  expanded?: boolean
  assigneeBotId?: string | null
  canOpenLocalFile?: boolean
  onInspectArtifact?: (evidence: ZtcEvidenceRef) => void
}): React.JSX.Element | null {
  const t = useTranslate()
  const [openingReview, setOpeningReview] = useState(false)
  const parsed = parseDelegationUiDeliverables(resultJson)
  const files = [
    ...new Set([
      ...parsed.deliverablePaths,
      ...(parsed.fullReportPath ? [parsed.fullReportPath] : [])
    ])
  ]
  const codeDeliveries = parsed.codeDeliveries
  if (
    parsed.artifactIds.length === 0 &&
    files.length === 0 &&
    codeDeliveries.length === 0 &&
    !parsed.verification
  ) {
    return null
  }

  const handleReviewCodeInEngineering = async (delivery: PelagoCodeDeliverySummary) => {
    if (openingReview) {
      return
    }
    setOpeningReview(true)
    try {
      const opened = await openWorktreeDiffInEngineeringMode({
        codeDelivery: delivery,
        bindBotId: assigneeBotId ?? null
      }).catch(() => false)
      if (!opened) {
        toast.error(
          t(
            'pelago.org.delegation.reviewInEngineeringFailed',
            'Could not open that code branch in Engineering Mode — the worktree may have been removed.'
          )
        )
      }
    } finally {
      setOpeningReview(false)
    }
  }

  const copyPath = async (filePath: string) => {
    try {
      await window.api.ui.writeClipboardText(filePath)
      toast.success(t('pelago.org.delegation.copiedDeliverablePath', 'Copied deliverable file path.'))
    } catch {
      toast.error(t('pelago.feedback.copyFailed', 'Could not copy to clipboard.'))
    }
  }

  const openOrCopyFile = async (filePath: string) => {
    if (canOpenLocalFile) {
      if (await openLocalDeliverableOrReveal(filePath)) {
        return
      }
      try {
        await window.api.ui.writeClipboardText(filePath)
        toast.info(
          t(
            'pelago.org.delegation.openDeliverableFallbackCopied',
            'Could not open file directly; copied its path instead.'
          )
        )
        return
      } catch {
        toast.error(t('pelago.feedback.copyFailed', 'Could not copy to clipboard.'))
        return
      }
    }
    await copyPath(filePath)
  }

  return (
    <div data-pelago-delegation-deliverables="" className="flex min-w-0 flex-col gap-1.5 pt-0.5">
      {codeDeliveries.map((delivery) => {
        const passedChecks = delivery.checks.filter((c) => c.exitCode === 0 && !c.timedOut).length
        const failedChecks = delivery.checks.filter((c) => c.exitCode !== 0 || c.timedOut).length
        return (
          <div
            key={delivery.worktreeId}
            data-pelago-code-delivery-card={delivery.worktreeId}
            className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-md border border-primary/25 bg-primary/5 px-2 py-1.5"
          >
            <div className="flex min-w-40 flex-1 basis-44 flex-wrap items-center gap-x-2 gap-y-1 text-3xs">
              <span className="inline-flex min-w-0 max-w-full items-center gap-1 font-mono font-medium text-foreground">
                <GitBranch className="size-3 shrink-0 text-primary" aria-hidden />
                <span className="truncate">{delivery.branch}</span>
              </span>
              {delivery.repoName ? (
                <span className="truncate text-muted-foreground">{delivery.repoName}</span>
              ) : null}
              <span className="inline-flex shrink-0 items-center gap-1 tabular-nums text-muted-foreground">
                <span>
                  {delivery.changedFileCount === 1
                    ? t('pelago.org.delegation.codeFilesCountOne', '1 file')
                    : t('pelago.org.delegation.codeFilesCount', '{{count}} files', {
                        count: delivery.changedFileCount
                      })}
                </span>
                <span className="font-mono text-status-success">+{delivery.addedLines}</span>
                <span className="font-mono text-destructive">-{delivery.removedLines}</span>
              </span>
              {delivery.checks.length > 0 ? (
                <span className="inline-flex shrink-0 items-center gap-1 tabular-nums text-muted-foreground">
                  {failedChecks > 0 ? (
                    <XCircle className="size-3 shrink-0 text-destructive" aria-hidden />
                  ) : (
                    <CheckCircle2 className="size-3 shrink-0 text-status-success" aria-hidden />
                  )}
                  <span>
                    {t('pelago.org.delegation.codeChecksSummary', 'Checks {{passed}}/{{total}}', {
                      passed: passedChecks,
                      total: delivery.checks.length
                    })}
                  </span>
                </span>
              ) : null}
            </div>
            {canOpenLocalFile ? (
              <Button
                type="button"
                size="xs"
                variant="default"
                disabled={openingReview}
                data-pelago-review-in-engineering={delivery.worktreeId}
                onClick={() => void handleReviewCodeInEngineering(delivery)}
                className="shrink-0"
              >
                <Code2 className="size-3 shrink-0" aria-hidden />
                <span>{t('pelago.org.delegation.reviewInEngineering', 'Review in Engineering')}</span>
              </Button>
            ) : null}
          </div>
        )
      })}

      {parsed.artifactIds.length > 0 || files.length > 0 || parsed.verification ? (
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          {parsed.verification ? (
        <PelagoVerificationBadge
          verdict={parsed.verification.verdict}
          groundedCount={parsed.verification.groundedCount}
          totalClaims={parsed.verification.totalClaims}
        />
      ) : null}
      {parsed.artifactIds.map((artifactId) =>
        onInspectArtifact ? (
          <button
            key={artifactId}
            type="button"
            data-pelago-delegation-artifact={artifactId}
            onClick={() =>
              onInspectArtifact({
                artifactId,
                verdict: parsed.verification?.verdict ?? 'unverified'
              })
            }
            className="inline-flex max-w-full cursor-pointer items-center gap-1 rounded-md border border-primary/30 bg-primary/10 px-1.5 py-0.5 text-3xs font-medium text-foreground transition-colors hover:border-primary/55 hover:bg-primary/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            title={t('pelago.org.delegation.inspectEvidence', 'Inspect verified evidence {{id}}', {
              id: artifactId
            })}
          >
            <FileCheck2 className="size-3 shrink-0 text-primary" aria-hidden />
            <span className="truncate font-mono">{artifactId}</span>
          </button>
        ) : (
          <span
            key={artifactId}
            data-pelago-delegation-artifact={artifactId}
            className="inline-flex max-w-full items-center gap-1 rounded-md border border-primary/30 bg-primary/10 px-1.5 py-0.5 text-3xs font-medium text-foreground"
          >
            <FileCheck2 className="size-3 shrink-0 text-primary" aria-hidden />
            <span className="truncate font-mono">{artifactId}</span>
          </span>
        )
      )}
      {files.map((filePath) => {
        const isFullReport =
          filePath === parsed.fullReportPath && isServerPersistedFullReportPath(filePath)
        const label = isFullReport
          ? t('pelago.org.delegation.fullReportFile', 'Full Report')
          : basenameOfFilePath(filePath)
        const primaryTitle = canOpenLocalFile
          ? t('pelago.org.delegation.openDeliverableFileTitle', 'Open file: {{path}}', {
              path: filePath
            })
          : t('pelago.org.delegation.copyDeliverablePathTitle', 'Copy path: {{path}}', {
              path: filePath
            })
        return (
          <div
            key={filePath}
            className="inline-flex max-w-full items-center overflow-hidden rounded-md border border-border/80 bg-background/80"
          >
            <button
              type="button"
              data-pelago-delegation-file={filePath}
              draggable={canOpenLocalFile && isLocalDraggableFilePath(filePath) ? true : undefined}
              onDragStart={
                canOpenLocalFile && isLocalDraggableFilePath(filePath)
                  ? (event) => {
                      handleOsFileDragStart(event, filePath)
                    }
                  : undefined
              }
              onClick={() => void openOrCopyFile(filePath)}
              className="inline-flex min-w-0 flex-1 items-center gap-1 px-1.5 py-0.5 text-3xs text-foreground/90 transition-colors hover:bg-accent/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
              title={primaryTitle}
            >
              <FileText className="size-3 shrink-0 text-muted-foreground" aria-hidden />
              <span className="truncate">{label}</span>
              {canOpenLocalFile ? (
                <ExternalLink className="size-2.5 shrink-0 text-muted-foreground/80" aria-hidden />
              ) : (
                <Copy className="size-2.5 shrink-0 text-muted-foreground/80" aria-hidden />
              )}
            </button>
            {canOpenLocalFile ? (
              <button
                type="button"
                data-pelago-delegation-file-copy={filePath}
                onClick={() => void copyPath(filePath)}
                aria-label={t(
                  'pelago.org.delegation.copyDeliverablePathTitle',
                  'Copy path: {{path}}',
                  { path: filePath }
                )}
                title={t('pelago.org.delegation.copyDeliverablePathTitle', 'Copy path: {{path}}', {
                  path: filePath
                })}
                className="inline-flex shrink-0 items-center border-l border-border/70 px-1 py-0.5 text-muted-foreground transition-colors hover:bg-accent/50 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
              >
                <Copy className="size-2.5 shrink-0" aria-hidden />
              </button>
            ) : null}
          </div>
        )
      })}
        </div>
      ) : null}
    </div>
  )
}

// Vertical Run Trajectory Timeline with Maker-Checker iteration pills, 0-token gate callouts, and Evidence Drawer triggers.
import { useState } from 'react'
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  Loader2,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  XCircle
} from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { Bot } from '../../../../shared/bot-types'
import type {
  PelagoPipelineNode,
  PelagoPipelineStepExecution
} from '../../../../shared/ztc-bots/pelago-pipeline-contract'
import {
  findPipelineNodePromptById,
  resolvePipelineStepDisplayTitle
} from '../../../../shared/ztc-bots/pelago-pipeline-step-title'
import type {
  PelagoVerifiedArtifactSummary,
  ZtcEvidenceRef
} from '../../../../shared/ztc-bots/pelago-verified-artifact-contract'
import { PelagoVerificationBadge } from '../pelago-evidence/PelagoEvidenceDrawer'
import { PelagoRunStepPromptBlock } from './PelagoRunStepPromptBlock'
import {
  formatLocalizedGateReason,
  formatLocalizedPipelineRunError
} from './pelago-pipeline-localized-messages'
import { stepResultWords } from './pelago-run-step-words'
import { formatPipelineDuration, formatPipelineDurationMs, pelagoTaskStateLabel } from './pelago-pipeline-status-styles'

const EMPTY_ARTIFACTS: readonly PelagoVerifiedArtifactSummary[] = []

type StepGroup = {
  nodeId: string
  nodeTitle: string
  nodeKind: PelagoPipelineStepExecution['nodeKind']
  attempts: PelagoPipelineStepExecution[]
}

function groupStepsByNode(steps: readonly PelagoPipelineStepExecution[]): StepGroup[] {
  const order: string[] = []
  const byNode = new Map<string, StepGroup>()
  for (const step of steps) {
    let group = byNode.get(step.nodeId)
    if (!group) {
      group = {
        nodeId: step.nodeId,
        nodeTitle: step.nodeTitle,
        nodeKind: step.nodeKind,
        attempts: []
      }
      byNode.set(step.nodeId, group)
      order.push(step.nodeId)
    }
    group.attempts.push(step)
  }
  return order.map((id) => byNode.get(id)!)
}

function StepStatusIcon({ status }: { status: PelagoPipelineStepExecution['status'] }) {
  if (status === 'completed') {
    return <CheckCircle2 className="size-4 shrink-0 text-[var(--status-success)]" aria-hidden />
  }
  if (status === 'working') {
    return (
      <Loader2
        className="size-4 shrink-0 animate-spin text-primary motion-reduce:animate-none"
        aria-hidden
      />
    )
  }
  if (status === 'input-required') {
    return (
      <AlertTriangle
        className="size-4 shrink-0 text-[var(--status-warning-foreground)]"
        aria-hidden
      />
    )
  }
  if (status === 'failed') {
    return <XCircle className="size-4 shrink-0 text-destructive" aria-hidden />
  }
  return <Clock className="size-4 shrink-0 text-muted-foreground" aria-hidden />
}

export function PelagoRunStepTimeline({
  steps,
  pipelineRootNode = null,
  bots,
  artifacts = EMPTY_ARTIFACTS,
  nowMs,
  onInspectEvidence
}: {
  steps: readonly PelagoPipelineStepExecution[]
  pipelineRootNode?: PelagoPipelineNode | null
  bots: readonly Bot[]
  artifacts?: readonly PelagoVerifiedArtifactSummary[]
  nowMs?: number
  onInspectEvidence: (evidence: ZtcEvidenceRef, title: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  const [selectionByNode, setSelectionByNode] = useState<
    Record<string, { index: number; latestId: string }>
  >({})
  const [expandedStepIds, setExpandedStepIds] = useState<Record<string, boolean>>({})
  const groups = groupStepsByNode(steps)
  const botNameById = new Map(bots.map((b) => [b.id, b.name]))
  const artifactById = new Map(artifacts.map((a) => [a.artifactId, a]))

  if (groups.length === 0) {
    return (
      <div className="rounded-lg border border-dashed border-border p-4 text-center text-xs text-muted-foreground">
        {t('pelago.pipelines.noStepsYet', 'Waiting for first step to start...')}
      </div>
    )
  }

  return (
    <ol className="relative flex flex-col gap-3 border-l border-border/80 pl-4">
      {groups.map((group) => {
        const latestIdx = group.attempts.length - 1
        const latestId = group.attempts[latestIdx]!.stepExecId
        const selection = selectionByNode[group.nodeId]
        const chosenIdx = selection?.latestId === latestId ? Math.min(selection.index, latestIdx) : latestIdx
        const hasRetries = new Set(group.attempts.map((step) => step.iteration)).size < group.attempts.length
        const active = group.attempts[chosenIdx]!
        const isGate = active.nodeKind === 'gate_step'
        const promptForTitle =
          active.nodeKind === 'agent_step' || active.nodeKind === 'remote_agent_step'
            ? (findPipelineNodePromptById(pipelineRootNode, group.nodeId) ?? active.renderedPrompt)
            : null
        const displayTitle = resolvePipelineStepDisplayTitle({
          title: group.nodeTitle,
          prompt: promptForTitle
        })
        const botLabel = active.botId ? (botNameById.get(active.botId) ?? active.botId) : null
        const canceledGate = isGate && active.status === 'canceled'
        const summaryText = canceledGate ? '' : stepResultWords(active, t)
        const isLongOutput = Boolean(
          summaryText && (summaryText.length > 80 || summaryText.split('\n').length > 3)
        )
        const isExpanded = Boolean(expandedStepIds[active.stepExecId])

        return (
          <li key={group.nodeId} className="relative min-w-0">
            <span
              className="absolute -left-[1.35rem] top-2.5 flex size-5 items-center justify-center rounded-full bg-background ring-2 ring-background"
              aria-hidden
            >
              <StepStatusIcon status={active.status} />
            </span>

            <div
              className={cn(
                'flex min-w-0 flex-col gap-2 overflow-hidden rounded-xl border p-3 shadow-xs',
                isGate ? 'border-dashed bg-muted/20' : 'bg-card'
              )}
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="truncate text-xs font-semibold text-foreground">
                      {displayTitle}
                    </span>
                    {isGate ? (
                      <Badge variant="secondary">
                        <span>{t('pelago.pipelines.zeroTokensPill', 'No model usage')}</span>
                      </Badge>
                    ) : null}
                  </div>
                  <div className="mt-0.5 flex flex-wrap items-center gap-2 text-3xs text-muted-foreground">
                    {botLabel ? <span>{botLabel}</span> : null}
                    {active.modelUsed && !isGate ? (
                      <span className="min-w-0 break-words [overflow-wrap:anywhere] font-mono">
                        {active.modelUsed}
                      </span>
                    ) : null}
                    <span className="tabular-nums">
                      {active.nodeKind === 'parallel' && typeof active.input?.durationMs === 'number'
                        ? formatPipelineDurationMs(active.input.durationMs)
                        : formatPipelineDuration(active.startedAt, active.finishedAt, nowMs)}
                    </span>
                    {active.costUsd > 0 ? (
                      <span className="font-mono tabular-nums">${active.costUsd.toFixed(4)}</span>
                    ) : null}
                    {active.usage ? (
                      <span className="font-mono tabular-nums">
                        {active.usage.cachedTokens
                          ? t(
                              'pelago.pipelines.usageSummaryCached',
                              'Read {{in}} / wrote {{out}} tokens · {{cached}} reused',
                              {
                                in: active.usage.inputTokens,
                                out: active.usage.outputTokens,
                                cached: active.usage.cachedTokens
                              }
                            )
                          : t('pelago.pipelines.usageSummary', 'Read {{in}} / wrote {{out}} tokens', {
                              in: active.usage.inputTokens,
                              out: active.usage.outputTokens
                            })}
                      </span>
                    ) : null}
                  </div>
                </div>

                {/* Maker-Checker iteration switcher pills */}
                {group.attempts.length > 1 ? (
                  <div className="flex flex-wrap items-center gap-1">
                    {group.attempts.map((att, idx) => {
                      const marker = att.status === 'completed' ? '✓' : att.status === 'failed' ? '✗' : pelagoTaskStateLabel(t, att.status)
                      return (
                        <button
                          key={att.stepExecId}
                          type="button"
                          aria-pressed={idx === chosenIdx}
                          onClick={() =>
                            setSelectionByNode((prev) => ({
                              ...prev,
                              [group.nodeId]: { index: idx, latestId }
                            }))
                          }
                          className={cn(
                            'inline-flex items-center gap-0.5 rounded-md border px-1.5 py-0.5 text-3xs font-medium tabular-nums transition-colors',
                            idx === chosenIdx
                              ? 'border-primary/50 bg-primary/10 text-primary'
                              : 'border-border text-muted-foreground hover:text-foreground'
                          )}
                        >
                          <RefreshCw className="size-2.5" aria-hidden />
                          <span>
                            {t('pelago.pipelines.iterPill', 'Iter {{n}}', { n: att.iteration })}
                            {hasRetries ? ` · #${idx + 1} ` : ' '}
                            {marker}
                          </span>
                        </button>
                      )
                    })}
                  </div>
                ) : null}
              </div>

              {/* Injected rework feedback banner on iteration > 1 */}
              {active.feedback && !isGate ? (
                <div className="min-w-0 break-words [overflow-wrap:anywhere] rounded-md border border-[var(--status-warning-border)] bg-[var(--status-warning-background)] px-2.5 py-1.5 text-3xs text-foreground">
                  <span className="font-semibold">
                    {t('pelago.pipelines.reworkFeedbackLabel', 'Why it was sent back:')}
                  </span>{' '}
                  {active.feedback}
                </div>
              ) : null}

              {/* 0-Token Gate pass/fail/skipped callout */}
              {active.gateResult && !canceledGate ? (() => {
                const isSkippedGate = Boolean(active.gateResult.simulated || active.gateResult.skipped)
                const isPassedGate = active.gateResult.passed && !isSkippedGate
                return (
                <div
                  className={cn(
                    'flex flex-col gap-1 rounded-lg border px-2.5 py-2 text-2xs',
                    isPassedGate
                      ? 'border-[var(--status-success-border)] bg-[var(--status-success-background)] text-foreground'
                      : isSkippedGate
                        ? 'border-border/70 bg-muted/40 text-foreground'
                        : 'border-[var(--status-warning-border)] bg-[var(--status-warning-background)] text-foreground'
                  )}
                >
                  <div className="flex items-center gap-1.5 font-medium">
                    {isPassedGate ? (
                      <ShieldCheck
                        className="size-3.5 shrink-0 text-[var(--status-success)]"
                        aria-hidden
                      />
                    ) : (
                      <ShieldAlert
                        className={cn(
                          'size-3.5 shrink-0',
                          isSkippedGate
                            ? 'text-muted-foreground'
                            : 'text-[var(--status-warning-foreground)]'
                        )}
                        aria-hidden
                      />
                    )}
                    <span className="min-w-0 break-words [overflow-wrap:anywhere]">
                      {formatLocalizedGateReason(t, active.gateResult)}
                    </span>
                  </div>
                  {active.gateResult.ungroundedTexts &&
                  active.gateResult.ungroundedTexts.length > 0 ? (
                    <ul className="list-disc pl-5 text-3xs text-muted-foreground">
                      {active.gateResult.ungroundedTexts.slice(0, 4).map((txt, idx) => (
                        <li key={`${idx}-${txt}`} className="line-clamp-1">
                          {txt}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </div>
                )
              })() : null}

              {/* VerifiedArtifact Evidence Badges -> opens PelagoEvidenceDrawer! */}
              {active.artifactIds.length > 0 ? (
                <div className="flex flex-wrap items-center gap-1.5">
                  {active.artifactIds.map((artId) => {
                    const summary = artifactById.get(artId)
                    const ver = summary?.verification ?? active.verification
                    if (!ver) {
                      return null
                    }
                    return (
                      <PelagoVerificationBadge
                        key={artId}
                        verdict={ver.verdict}
                        groundedCount={ver.groundedCount}
                        totalClaims={ver.totalClaims}
                        onClick={() =>
                          onInspectEvidence(
                            { artifactId: artId, verdict: ver.verdict },
                            `${summary?.title ?? displayTitle} · ${t('pelago.evidence.drawerTitle', 'See the source text')}`
                          )
                        }
                      />
                    )
                  })}
                  <span className="text-3xs text-muted-foreground">
                    {t('pelago.pipelines.clickEvidenceHint', 'Click to inspect source highlights')}
                  </span>
                </div>
              ) : null}

              <PelagoRunStepPromptBlock renderedPrompt={active.renderedPrompt} isGate={isGate} exitCode={isGate && active.gateResult?.gateKind === 'shell' ? active.gateResult.exitCode : undefined} />

              {summaryText ? (
                <div className="space-y-1">
                  <div className="rounded-md bg-muted/30 px-2.5 py-1.5">
                    <p
                      className={cn(
                        'whitespace-pre-wrap break-words [overflow-wrap:anywhere] text-2xs leading-relaxed text-foreground',
                        isLongOutput && !isExpanded && 'line-clamp-4'
                      )}
                    >
                      {summaryText}
                    </p>
                  </div>
                  <div className="flex items-center gap-1">
                    {isLongOutput ? (
                      <Button
                        type="button"
                        size="xs"
                        variant="ghost"
                        onClick={() =>
                          setExpandedStepIds((prev) => ({
                            ...prev,
                            [active.stepExecId]: !prev[active.stepExecId]
                          }))
                        }
                      >
                        {isExpanded ? (
                          <>
                            <ChevronUp className="size-3" aria-hidden />
                            {t('pelago.pipelines.collapseOutput', 'Collapse')}
                          </>
                        ) : (
                          <>
                            <ChevronDown className="size-3" aria-hidden />
                            {t('pelago.pipelines.expandOutput', 'Expand output')}
                          </>
                        )}
                      </Button>
                    ) : null}
                    <Button
                      type="button"
                      size="xs"
                      variant="ghost"
                      onClick={() => {
                        void navigator.clipboard.writeText(summaryText).then(
                          () => toast.success(t('pelago.pipelines.outputCopied', 'Output copied.')),
                          () =>
                            toast.error(t('pelago.pipelines.copyFailed', 'Could not copy output.'))
                        )
                      }}
                    >
                      <Copy className="size-3" aria-hidden />
                      {t('pelago.pipelines.copyOutput', 'Copy')}
                    </Button>
                  </div>
                </div>
              ) : null}

              {active.errorMessage && (!active.gateResult || canceledGate) ? (
                <p className="min-w-0 break-words [overflow-wrap:anywhere] rounded-md bg-destructive/10 px-2.5 py-1.5 text-2xs text-destructive">
                  {formatLocalizedPipelineRunError(t, active.errorMessage)}
                </p>
              ) : null}
            </div>
          </li>
        )
      })}
    </ol>
  )
}

// One saved workflow: its plan in plain words, the ways to change it, and run, on/off, copy, export and delete.
import { useState } from 'react'
import { Copy, Download, Loader2, Play, Terminal, Trash2 } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { PelagoSavedWorkflowChange } from '@/components/pelago-workflows/PelagoSavedWorkflowChange'
import { PelagoSavedWorkflowPlan } from '@/components/pelago-workflows/PelagoSavedWorkflowPlan'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { Bot } from '../../../../shared/bot-types'
import { resolveDynamicOrgBotTarget } from '../../../../shared/ztc-bots/pelago-org-tree'
import { pipelineContainsShellGate } from '../../../../shared/ztc-bots/pelago-pipeline-ast-checks'
import { resolvePipelineStepDisplayTitle } from '../../../../shared/ztc-bots/pelago-pipeline-step-title'
import type {
  PelagoPipelineDefinition,
  PelagoPipelineNode,
  PelagoPipelineRun
} from '../../../../shared/ztc-bots/pelago-pipeline-contract'
import {
  formatPipelineCostCapUsd,
  pelagoTaskStateBadgeVariant,
  pelagoTaskStateLabel
} from './pelago-pipeline-status-styles'
import type { PelagoPipelineBusyAction } from './use-pelago-pipeline-actions'

// Check only unconditional steps. Branches, subpipelines and department
// selectors need runtime context that isn't available in the card.
function unstaffedStep(node: PelagoPipelineNode, bots: readonly Bot[]): string | null {
  if (node.kind === 'agent_step' && !/^(dept:|\$dept_head)/i.test(node.botTarget)) {
    const bot = resolveDynamicOrgBotTarget(bots, node.botTarget)
    return !bot || bot.paused
      ? resolvePipelineStepDisplayTitle({ title: node.title, prompt: node.promptTemplate })
      : null
  }
  const children =
    node.kind === 'sequence'
      ? node.steps
      : node.kind === 'parallel'
        ? node.branches
        : node.kind === 'loop'
          ? node.body
          : []
  for (const child of children) {
    const missing = unstaffedStep(child, bots)
    if (missing) {
      return missing
    }
  }
  return null
}

function pipelineAccentBarClass(
  enabled: boolean,
  lastStatus?: PelagoPipelineRun['status']
): string {
  if (!enabled) {
    return 'bg-muted-foreground/25'
  }
  if (lastStatus === 'working' || lastStatus === 'submitted') {
    return 'bg-primary'
  }
  if (lastStatus === 'input-required') {
    return 'bg-ztc-chart-3'
  }
  if (lastStatus === 'failed') {
    return 'bg-destructive/80'
  }
  return 'bg-primary/70'
}

export function PelagoPipelineCard({
  pipeline,
  lastRun,
  bots,
  offline,
  runningBusy,
  busyAction = null,
  onRun,
  onToggle,
  onEdit,
  onDuplicate,
  onExport,
  onDelete,
  onInspectRun
}: {
  pipeline: PelagoPipelineDefinition
  lastRun: PelagoPipelineRun | null
  bots: readonly Bot[]
  offline: boolean
  runningBusy: boolean
  busyAction?: PelagoPipelineBusyAction | null
  onRun: () => void
  onToggle: (enabled: boolean) => void
  onEdit: () => void
  onDuplicate: () => void
  onExport: () => void
  onDelete: () => void
  onInspectRun: (runId: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  const [confirmDelete, setConfirmDelete] = useState(false)
  const hasShell = pipelineContainsShellGate(pipeline.rootNode)
  const disabled = offline || runningBusy

  const missingStep = unstaffedStep(pipeline.rootNode, bots)

  return (
    <article
      data-pelago-pipeline-card=""
      className={cn(
        '@container pelago-surface-card flex flex-col overflow-hidden rounded-xl border border-border/80 bg-card shadow-xs transition-colors hover:border-primary/35',
        !pipeline.enabled && 'opacity-75'
      )}
    >
      <div
        aria-hidden
        className={cn(
          'h-1 w-full transition-colors',
          pipelineAccentBarClass(pipeline.enabled, lastRun?.status)
        )}
      />
      <div className="flex flex-col gap-2.5 p-3.5">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <h3 className="truncate text-sm font-semibold text-foreground">{pipeline.name}</h3>
              <Badge variant="outline">
                <span className="font-mono tabular-nums">v{pipeline.version}</span>
              </Badge>
              {hasShell ? (
                <Badge variant="warning">
                  <span className="inline-flex items-center gap-1">
                    <Terminal className="size-2.5" aria-hidden />
                    {t('pelago.pipelines.shellGateBadge', 'Runs check commands')}
                  </span>
                </Badge>
              ) : null}
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <Button
              size="xs"
              disabled={disabled || Boolean(missingStep)}
              onClick={onRun}
              aria-label={t('pelago.pipelines.runNow', 'Run')}
            >
              {runningBusy && (!busyAction || busyAction === 'run') ? (
                <Loader2 className="size-3 animate-spin motion-reduce:animate-none" aria-hidden />
              ) : (
                <Play className="size-3" aria-hidden />
              )}
              {t('pelago.pipelines.runNow', 'Run')}
            </Button>
            <Switch
              checked={pipeline.enabled}
              disabled={disabled}
              onCheckedChange={onToggle}
              aria-label={t('pelago.pipelines.toggleEnabled', 'Toggle workflow enabled')}
            />
          </div>
        </div>

        <PelagoSavedWorkflowPlan pipeline={pipeline} bots={bots} />

        <PelagoSavedWorkflowChange
          pipeline={pipeline}
          bots={bots}
          disabled={disabled}
          onEdit={onEdit}
        />

        {/* Footer metadata & actions */}
        <div className="flex flex-wrap items-center justify-between gap-2 text-3xs text-muted-foreground">
          <div className="flex flex-wrap items-center gap-2">
            {lastRun ? (
              <button
                type="button"
                onClick={() => onInspectRun(lastRun.runId)}
                className="inline-flex items-center gap-1.5 rounded-md hover:text-foreground"
              >
                <Badge variant={pelagoTaskStateBadgeVariant(lastRun.status)}>
                  <span>{pelagoTaskStateLabel(t, lastRun.status, lastRun.pausedReason)}</span>
                </Badge>
                <span className="font-mono tabular-nums">${lastRun.totalCostUsd.toFixed(4)}</span>
              </button>
            ) : (
              <span>{t('pelago.pipelines.neverRun', 'No runs yet')}</span>
            )}
            {missingStep ? (
              <span className="text-foreground">
                {bots.length === 0
                  ? t(
                      'pelago.pipelines.noEmployeesToRun',
                      'Hire an active employee before running “{{step}}”.',
                      { step: missingStep }
                    )
                  : t(
                      'pelago.pipelines.unstaffedStep',
                      'Edit “{{step}}” to assign an active employee before running.',
                      { step: missingStep }
                    )}
              </span>
            ) : null}
            {pipeline.maxTotalCostUsd !== null ? (
              <span className="tabular-nums">
                {t('pelago.pipelines.costCapLabel', 'Cap ${{usd}}', {
                  usd: formatPipelineCostCapUsd(pipeline.maxTotalCostUsd)
                })}
              </span>
            ) : null}
          </div>
          <div className="flex items-center gap-1">
            <Button
              size="icon-xs"
              variant="ghost"
              disabled={disabled}
              onClick={onDuplicate}
              title={t('pelago.pipelines.duplicate', 'Duplicate')}
              aria-label={t('pelago.pipelines.duplicate', 'Duplicate')}
            >
              {runningBusy && busyAction === 'duplicate' ? (
                <Loader2 className="size-3 animate-spin motion-reduce:animate-none" aria-hidden />
              ) : (
                <Copy className="size-3" aria-hidden />
              )}
            </Button>
            <Button
              size="icon-xs"
              variant="ghost"
              disabled={runningBusy}
              onClick={onExport}
              title={t('pelago.pipelines.exportBlueprint', 'Export as file')}
              aria-label={t('pelago.pipelines.exportBlueprint', 'Export as file')}
            >
              <Download className="size-3" aria-hidden />
            </Button>
            {confirmDelete ? (
              <div className="flex items-center gap-1">
                <Button
                  size="xs"
                  variant="destructive"
                  disabled={disabled}
                  onClick={() => {
                    setConfirmDelete(false)
                    onDelete()
                  }}
                >
                  {runningBusy && busyAction === 'delete' ? (
                    <Loader2
                      className="size-3 animate-spin motion-reduce:animate-none"
                      aria-hidden
                    />
                  ) : null}
                  {t('pelago.pipelines.confirm', 'Confirm')}
                </Button>
                <Button
                  size="xs"
                  variant="ghost"
                  disabled={runningBusy}
                  onClick={() => setConfirmDelete(false)}
                >
                  {t('pelago.common.cancel', 'Cancel')}
                </Button>
              </div>
            ) : (
              <Button
                size="icon-xs"
                variant="ghost"
                disabled={disabled}
                onClick={() => setConfirmDelete(true)}
                title={t('pelago.common.delete', 'Delete')}
                aria-label={t('pelago.common.delete', 'Delete')}
              >
                {runningBusy && busyAction === 'delete' ? (
                  <Loader2 className="size-3 animate-spin motion-reduce:animate-none" aria-hidden />
                ) : (
                  <Trash2 className="size-3" aria-hidden />
                )}
              </Button>
            )}
          </div>
        </div>
      </div>
    </article>
  )
}

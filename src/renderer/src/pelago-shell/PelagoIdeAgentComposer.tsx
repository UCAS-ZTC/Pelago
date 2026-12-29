// Model Routing Center picker, execution-target toggle, and backward-compatible composer exports for PelagoIdeAgentPanel.
import { useMemo, useState } from 'react'
import { Check, Cpu, FileDiff, GitBranch, Laptop, Layers, SlidersHorizontal } from 'lucide-react'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { getAgentLabel } from '@/lib/agent-catalog/agent-catalog'
import { cn } from '@/lib/class-names'
import type { TuiAgent } from '../../../shared/agent-launch/catalog/tui-agent'
import {
  isModelFabricProviderRunnable,
  isModelFabricRouteGroupRunnable
} from '../../../shared/model-fabric/model-fabric-readiness'
import type {
  ModelFabricProvider,
  ModelFabricRouteGroup
} from '../../../shared/model-fabric/model-fabric-schemas'
import type { IdeAgentMode } from './PelagoIdeAgentModeSelector'
import type {
  PelagoIdeExecutionTarget,
  PelagoIdeModelSelectionRef
} from './pelago-ide-agent-session-storage'

export type { IdeAgentMode }

export function formatPelagoIdeAgentName(
  agent: TuiAgent,
  t: ReturnType<typeof useTranslate>
): string {
  if (agent === 'pelago-direct') {
    return t('pelago.ide.directAgentLabel', 'Pelago Direct')
  }
  return getAgentLabel(agent)
}

export function PelagoIdeChangedFilesBar({
  gitChangedCount,
  onReviewChanges
}: {
  gitChangedCount: number
  onReviewChanges: () => void
}): React.JSX.Element | null {
  const t = useTranslate()
  if (gitChangedCount <= 0) {
    return null
  }
  return (
    <div
      data-pelago-ide-changed-files=""
      className="flex items-center justify-between gap-2 rounded-lg border border-sidebar-border bg-background/70 px-2.5 py-1.5 text-2xs"
    >
      <span className="inline-flex min-w-0 items-center gap-1.5 font-medium text-sidebar-foreground/85 tabular-nums">
        <FileDiff className="size-3.5 shrink-0 text-primary" aria-hidden />
        <span className="truncate">
          {t('pelago.ide.changedFilesCount', '{{count}} files changed', {
            count: gitChangedCount
          })}
        </span>
      </span>
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            data-pelago-ide-review-btn=""
            onClick={onReviewChanges}
            className="shrink-0 cursor-pointer whitespace-nowrap rounded border border-sidebar-border bg-sidebar-accent/70 px-2 py-0.5 text-3xs font-medium text-sidebar-foreground transition-colors hover:bg-sidebar-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring"
          >
            {t('pelago.ide.reviewChanges', 'Review')}
          </button>
        </TooltipTrigger>
        <TooltipContent side="top" sideOffset={4}>
          {t('pelago.ide.reviewChangesTooltip', 'Open combined diff of all workspace changes')}
        </TooltipContent>
      </Tooltip>
    </div>
  )
}

export function PelagoIdeExecutionTargetToggle({
  executionTarget,
  targetBranch,
  isGitWorkspace,
  locked,
  disabled,
  onChange
}: {
  executionTarget: PelagoIdeExecutionTarget
  targetBranch?: string
  isGitWorkspace: boolean
  locked: boolean
  disabled?: boolean
  onChange: (next: PelagoIdeExecutionTarget) => void
}): React.JSX.Element {
  const t = useTranslate()
  const isWorktree = executionTarget === 'worktree'
  const cannotUseWorktree = !isGitWorkspace
  const buttonDisabled = Boolean(disabled || locked || (!isWorktree && cannotUseWorktree))

  const label = isWorktree
    ? targetBranch
      ? t('pelago.ide.targetWorktreeBranch', 'Worktree: {{branch}}', { branch: targetBranch })
      : t('pelago.ide.targetWorktree', 'Isolated Worktree')
    : t('pelago.ide.targetLocal', 'Current Directory')

  const tooltip = cannotUseWorktree
    ? t('pelago.ide.targetWorktreeDisabledNonGit', 'Isolated worktree requires a Git repository')
    : locked
      ? t('pelago.ide.targetLockedHint', 'Execution target is locked after thread starts')
      : isWorktree
        ? t('pelago.ide.targetWorktreeTooltip', 'Run edits in an isolated Git worktree branch and merge or discard when done')
        : t('pelago.ide.targetLocalTooltip', 'Run directly in the active workspace directory; click to switch to an isolated Git worktree')

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className="inline-flex">
          <button
            type="button"
            disabled={buttonDisabled}
            data-pelago-ide-execution-target={executionTarget}
            aria-label={tooltip}
            onClick={() => onChange(isWorktree ? 'local' : 'worktree')}
            className={cn(
              'inline-flex h-6 max-w-32 shrink-0 cursor-pointer items-center gap-1 rounded-md border px-1.5 text-3xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50',
              isWorktree
                ? 'border-primary/40 bg-primary/12 text-foreground hover:bg-primary/18'
                : 'border-border/80 bg-muted/40 text-muted-foreground hover:bg-accent hover:text-foreground'
            )}
          >
            {isWorktree ? (
              <GitBranch className="size-3 shrink-0 text-primary" aria-hidden />
            ) : (
              <Laptop className="size-3 shrink-0" aria-hidden />
            )}
            <span className="truncate">{label}</span>
          </button>
        </span>
      </TooltipTrigger>
      <TooltipContent side="top" sideOffset={4}>
        {tooltip}
      </TooltipContent>
    </Tooltip>
  )
}

export function PelagoIdeModelRoutingPicker({
  selectedAgent,
  availableAgents,
  providers,
  routeGroups,
  activeModelSelection,
  defaultModelFabric,
  disabled,
  lockCrossEngine = false,
  lockCrossEngineTooltip,
  onSelectModel,
  onSelectAgent,
  onOpenModelFabricSettings
}: {
  selectedAgent: TuiAgent | null
  availableAgents: readonly TuiAgent[]
  providers: readonly ModelFabricProvider[]
  routeGroups: readonly ModelFabricRouteGroup[]
  activeModelSelection: PelagoIdeModelSelectionRef | null
  defaultModelFabric: PelagoIdeModelSelectionRef | null
  disabled?: boolean
  lockCrossEngine?: boolean
  lockCrossEngineTooltip?: string
  onSelectModel: (selection: PelagoIdeModelSelectionRef) => void
  onSelectAgent: (agent: TuiAgent) => void
  onOpenModelFabricSettings?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const [open, setOpen] = useState(false)

  const runnableProviders = useMemo(
    () => providers.filter(isModelFabricProviderRunnable),
    [providers]
  )
  const runnableGroups = useMemo(() => {
    const byId = new Map(providers.map((p) => [p.id, p]))
    return routeGroups.filter((g) => isModelFabricRouteGroupRunnable(g, byId))
  }, [providers, routeGroups])

  const effectiveSelection = activeModelSelection ?? defaultModelFabric
  const modelRoutingSwitchesEngine = lockCrossEngine && selectedAgent !== 'pelago-direct'
  const triggerLabel =
    selectedAgent === 'pelago-direct' && effectiveSelection
      ? effectiveSelection.modelId
      : selectedAgent
        ? formatPelagoIdeAgentName(selectedAgent, t)
        : t('pelago.ide.noCodingAgent', 'No coding agent')

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          disabled={disabled}
          data-pelago-ide-model-picker=""
          aria-label={t('pelago.ide.modelPickerAria', 'Model Routing Center and agent picker')}
          title={t('pelago.ide.modelRoutingCenter', 'Model Routing Center')}
          className="inline-flex h-6 max-w-36 shrink-0 cursor-pointer items-center gap-1 rounded-md px-1.5 text-3xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-45"
        >
          <Cpu className="size-3 shrink-0 text-primary/85" aria-hidden />
          <span className="truncate">{triggerLabel}</span>
        </button>
      </PopoverTrigger>
      <PopoverContent side="top" align="start" sideOffset={6} className="w-72">
        <div className="space-y-1.5 p-1.5">
          <div className="flex items-center justify-between px-2 py-0.5">
            <span className="inline-flex items-center gap-1 text-3xs font-semibold tracking-wide text-muted-foreground uppercase">
              <Layers className="size-3 text-primary" aria-hidden />
              <span>{t('pelago.ide.modelRoutingCenter', 'Model Routing Center')}</span>
            </span>
            {onOpenModelFabricSettings ? (
              <button
                type="button"
                onClick={() => {
                  setOpen(false)
                  onOpenModelFabricSettings()
                }}
                className="inline-flex cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 text-3xs font-medium text-primary hover:bg-primary/10"
              >
                <SlidersHorizontal className="size-2.5" aria-hidden />
                <span>{t('pelago.ide.configureModelFabricShort', 'Configure')}</span>
              </button>
            ) : null}
          </div>

          <div className="scrollbar-sleek flex max-h-60 flex-col gap-0.5 overflow-y-auto">
            {runnableGroups.map((group) => {
              const isSelected =
                selectedAgent === 'pelago-direct' &&
                effectiveSelection?.providerId === 'group' &&
                effectiveSelection.modelId === group.id
              return (
                <button
                  key={`group:${group.id}`}
                  type="button"
                  disabled={modelRoutingSwitchesEngine}
                  title={modelRoutingSwitchesEngine ? lockCrossEngineTooltip : undefined}
                  onClick={() => {
                    onSelectModel({ providerId: 'group', modelId: group.id })
                    setOpen(false)
                  }}
                  className={cn(
                    'flex w-full cursor-pointer items-center justify-between gap-2 rounded-md px-2 py-1 text-left text-xs hover:bg-accent disabled:cursor-not-allowed disabled:opacity-45',
                    isSelected && 'bg-accent/70 font-medium'
                  )}
                >
                  <span className="min-w-0 truncate">{group.label}</span>
                  {isSelected ? <Check className="size-3 shrink-0 text-primary" aria-hidden /> : null}
                </button>
              )
            })}

            {runnableProviders.map((provider) =>
              provider.models
                .filter((m) => m.id.trim() && m.enabled !== false)
                .map((model) => {
                  const isSelected =
                    selectedAgent === 'pelago-direct' &&
                    effectiveSelection?.providerId === provider.id &&
                    effectiveSelection.modelId === model.id
                  return (
                    <button
                      key={`${provider.id}:${model.id}`}
                      type="button"
                      disabled={modelRoutingSwitchesEngine}
                      title={modelRoutingSwitchesEngine ? lockCrossEngineTooltip : undefined}
                      data-pelago-ide-model-option={`${provider.id}/${model.id}`}
                      onClick={() => {
                        onSelectModel({ providerId: provider.id, modelId: model.id })
                        setOpen(false)
                      }}
                      className={cn(
                        'flex w-full cursor-pointer items-center justify-between gap-2 rounded-md px-2 py-1 text-left text-xs hover:bg-accent disabled:cursor-not-allowed disabled:opacity-45',
                        isSelected && 'bg-accent/70 font-medium'
                      )}
                    >
                      <span className="min-w-0 flex-1">
                        <span className="block truncate">{model.displayName || model.id}</span>
                        <span className="block truncate text-3xs text-muted-foreground">
                          {provider.label}
                        </span>
                      </span>
                      {isSelected ? (
                        <Check className="size-3 shrink-0 text-primary" aria-hidden />
                      ) : null}
                    </button>
                  )
                })
            )}

            {runnableGroups.length === 0 && runnableProviders.length === 0 ? (
              <div className="px-2 py-1.5 text-3xs text-muted-foreground">
                {t('pelago.ide.noModelFabricProviders', 'No runnable model providers configured yet.')}
              </div>
            ) : null}

            {availableAgents.length > 1 ? (
              <>
                <div className="my-1 border-t border-border/60" />
                <div className="px-2 py-0.5 text-3xs font-medium text-muted-foreground">
                  {t('pelago.ide.agentPickerAria', 'Select coding agent')}
                </div>
                {availableAgents.map((agent) => {
                  const active = selectedAgent === agent
                  const lockedByRun = lockCrossEngine && !active
                  return (
                    <button
                      key={agent}
                      type="button"
                      data-pelago-ide-agent-option={agent}
                      disabled={lockedByRun}
                      title={lockedByRun ? lockCrossEngineTooltip : undefined}
                      onClick={() => {
                        onSelectAgent(agent)
                        setOpen(false)
                      }}
                      className={cn(
                        'flex w-full cursor-pointer items-center justify-between gap-2 rounded-md px-2 py-1 text-left text-xs hover:bg-accent disabled:cursor-not-allowed disabled:opacity-45',
                        active && 'bg-accent/70 font-medium'
                      )}
                    >
                      <span className="truncate">{formatPelagoIdeAgentName(agent, t)}</span>
                      {active ? <Check className="size-3 shrink-0 text-primary" aria-hidden /> : null}
                    </button>
                  )
                })}
              </>
            ) : null}
          </div>
        </div>
      </PopoverContent>
    </Popover>
  )
}

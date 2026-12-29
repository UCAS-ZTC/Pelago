// 1-Click SOP Pipeline Blueprints strip (symmetric 2-col grid + custom compose card) + deployment flow.
import { useRef, useState } from 'react'
import { Plus, Sparkles, Upload, Workflow } from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { runWithFinally } from '@/lib/run-with-finally'
import type { Bot } from '../../../../shared/bot-types'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import { resolveDynamicOrgBotTarget } from '../../../../shared/ztc-bots/pelago-org-tree'
import type { PelagoA2aPeerConfig } from '../../../../shared/pelago-a2a/pelago-a2a-contract'
import type { PelagoPipelineDefinition } from '../../../../shared/ztc-bots/pelago-pipeline-contract'
import { extractPipelineInputVariables } from '../../../../shared/ztc-bots/pelago-pipeline-input-vars'
import { departmentAccentBarClass } from '../pelago-org/pelago-org-display'
import { PelagoPipelineBlueprintDeployDialog } from './PelagoPipelineBlueprintDeployDialog'
import {
  PELAGO_PIPELINE_BLUEPRINTS,
  matchBlueprintRolesToBots,
  type PelagoPipelineBlueprint
} from './pelago-pipeline-blueprints'
import {
  startPelagoPipelineRun,
  upsertPelagoPipeline,
  type PelagoPipelinesRpcTarget
} from './pelago-pipelines-client'
import { withReadableExamples } from './pelago-pipeline-blueprint-inputs'
import { usePelagoPipelineWorkspaceOptions } from './use-pelago-pipeline-actions'

export function PelagoPipelineBlueprintsStrip({
  bots,
  existingIds,
  a2aPeers,
  hostId = 'local',
  target,
  offline,
  fillSpace = false,
  onA2aDialogOpenChange,
  onRunPipeline,
  onNewPipeline,
  onOpenImport,
  onDeployed
}: {
  bots: readonly Bot[]
  existingIds: ReadonlySet<string>
  a2aPeers?: readonly PelagoA2aPeerConfig[]
  hostId?: ExecutionHostId
  target: PelagoPipelinesRpcTarget
  offline: boolean
  fillSpace?: boolean
  onA2aDialogOpenChange?: (open: boolean) => void
  onRunPipeline?: (pipeline: PelagoPipelineDefinition) => void
  onNewPipeline?: () => void
  onOpenImport?: () => void
  onDeployed: (pipelineId: string, runId?: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  const [selectedBp, setSelectedBp] = useState<PelagoPipelineBlueprint | null>(null)
  const [roleBindings, setRoleBindings] = useState<Record<string, string>>({})
  const [selectedPeerId, setSelectedPeerId] = useState<string>('')
  const [selectedWorktreeId, setSelectedWorktreeId] = useState<string>('')
  const [deployMode, setDeployMode] = useState<'create' | 'run' | null>(null)
  const deployingRef = useRef(false)
  const { options: workspaceOptions } = usePelagoPipelineWorkspaceOptions(hostId)

  const enabledPeers = (a2aPeers ?? []).filter((p) => p.enabled)
  // An owner starting a blueprint has no initiating bot for $manager.
  const missingRole = selectedBp?.roles.find((slot) => {
    const bot = resolveDynamicOrgBotTarget(bots, roleBindings[slot.slotId] ?? slot.fallbackSelector)
    return !bot || bot.paused
  })
  const effectivePeerId =
    selectedPeerId && enabledPeers.some((p) => p.peerId === selectedPeerId)
      ? selectedPeerId
      : (enabledPeers[0]?.peerId ?? '')
  const effectiveWorktreeId =
    selectedWorktreeId && workspaceOptions.some((w) => w.id === selectedWorktreeId)
      ? selectedWorktreeId
      : (workspaceOptions[0]?.id ?? '')

  const closeDialog = () => {
    if (deployingRef.current) {
      return
    }
    setSelectedBp(null)
    setSelectedPeerId('')
    setSelectedWorktreeId('')
    onA2aDialogOpenChange?.(false)
  }

  const forceCloseDialog = () => {
    setSelectedBp(null)
    setSelectedPeerId('')
    setSelectedWorktreeId('')
    onA2aDialogOpenChange?.(false)
  }

  const openBlueprint = (bp: PelagoPipelineBlueprint) => {
    setRoleBindings(matchBlueprintRolesToBots(bp, bots))
    setSelectedPeerId('')
    setSelectedWorktreeId(bp.requiresWorkspace ? (workspaceOptions[0]?.id ?? '') : '')
    setSelectedBp(bp)
    onA2aDialogOpenChange?.(Boolean(bp.requiresA2aPeer))
  }

  const handleDeploy = async (runImmediately: boolean) => {
    if (!selectedBp || deployingRef.current) {
      return
    }
    const ready =
      !missingRole &&
      (!selectedBp.requiresA2aPeer || Boolean(effectivePeerId)) &&
      (!selectedBp.requiresWorkspace || Boolean(effectiveWorktreeId))
    if (offline || (runImmediately && !ready)) {
      return
    }
    deployingRef.current = true
    setDeployMode(runImmediately ? 'run' : 'create')
    const bp = selectedBp
    const title = t(bp.titleKey, bp.titleFallback)
    const summary = t(bp.summaryKey, bp.summaryFallback)
    const bindings = bp.requiresA2aPeer
      ? { ...roleBindings, ...(effectivePeerId ? { a2aPeer: effectivePeerId } : {}) }
      : roleBindings
    await runWithFinally(
      async () => {
        let saved: Awaited<ReturnType<typeof upsertPelagoPipeline>>
        try {
          saved = await upsertPelagoPipeline(
            {
              pipelineId: existingIds.has(bp.id) ? undefined : bp.id,
              name: title,
              description: summary,
              enabled: ready,
              rootNode: bp.buildRootNode(bindings),
              ...(bp.defaultState ? { defaultState: withReadableExamples(bp.defaultState, t) } : {}),
              ...(bp.requiresWorkspace
                ? {
                    requiresWorkspace: true,
                    defaultWorktreeId: effectiveWorktreeId || null
                  }
                : {}),
              ...(bp.defaultSchedule ? { schedule: bp.defaultSchedule } : {}),
              maxTotalCostUsd: 2
            },
            target
          )
        } catch (err) {
          toast.error(
            err instanceof Error
              ? err.message
              : t('pelago.pipelines.saveFailed', 'Failed to save workflow.')
          )
          return
        }
        if (saved.proposed) {
          toast.info(
            t('pelago.pipelines.proposedNotice', 'Submitted. It takes effect after you approve it.')
          )
          forceCloseDialog()
          return
        }
        const pid = saved.pipeline?.pipelineId ?? bp.id
        if (runImmediately && saved.pipeline) {
          const inputVars = extractPipelineInputVariables(
            saved.pipeline.rootNode,
            saved.pipeline.defaultState
          )
          if (inputVars.length > 0 && onRunPipeline) {
            toast.success(
              t('pelago.pipelines.bpDeployed', 'Created "{{name}}" from the template.', {
                name: title
              })
            )
            forceCloseDialog()
            onDeployed(pid)
            onRunPipeline(saved.pipeline)
            return
          }
          try {
            const started = await startPelagoPipelineRun(
              {
                pipelineId: pid,
                input: {},
                ...(bp.requiresWorkspace && effectiveWorktreeId
                  ? { worktreeId: effectiveWorktreeId }
                  : {})
              },
              target
            )
            toast.success(
              t('pelago.pipelines.bpDeployedAndRun', 'Created "{{name}}" and started it.', {
                name: title
              })
            )
            forceCloseDialog()
            onDeployed(pid, started.run.runId)
            return
          } catch (err) {
            toast.error(
              err instanceof Error
                ? err.message
                : t('pelago.pipelines.runFailed', 'Failed to start run.')
            )
            forceCloseDialog()
            onDeployed(pid)
            return
          }
        }
        toast.success(
          t('pelago.pipelines.bpDeployed', 'Created "{{name}}" from the template.', { name: title })
        )
        forceCloseDialog()
        onDeployed(pid)
      },
      () => {
        deployingRef.current = false
        setDeployMode(null)
      }
    )
  }

  return (
    <>
      <div
        data-pelago-pipeline-blueprints=""
        className={cn('@container flex flex-col', fillSpace && 'min-h-0 flex-1')}
      >
        <div
          className={cn(
            'grid grid-cols-1 gap-3 @[36rem]:grid-cols-2',
            fillSpace && 'min-h-0 flex-1 auto-rows-fr'
          )}
        >
          {PELAGO_PIPELINE_BLUEPRINTS.map((bp) => {
            const isDeployed = existingIds.has(bp.id)
            return (
              <article
                key={bp.id}
                className="pelago-surface-card flex flex-col overflow-hidden rounded-xl border border-border/85 bg-card transition-colors hover:border-primary/40"
              >
                <div className={cn('h-1 w-full', departmentAccentBarClass(bp.accentToken))} />
                <div className="flex flex-1 flex-col gap-2.5 p-4">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <Workflow className="size-3.5 shrink-0 text-primary" aria-hidden />
                      <h3 className="truncate text-xs font-semibold tracking-tight text-foreground">
                        {t(bp.titleKey, bp.titleFallback)}
                      </h3>
                    </div>
                    {isDeployed ? (
                      <Badge variant="secondary">
                        <span>{t('pelago.pipelines.deployed', 'Created')}</span>
                      </Badge>
                    ) : null}
                  </div>
                  <p className="line-clamp-2 text-2xs leading-relaxed text-muted-foreground">
                    {t(bp.summaryKey, bp.summaryFallback)}
                  </p>
                  <div className="pelago-inset-well rounded-lg px-2.5 py-2 font-mono text-3xs leading-relaxed text-muted-foreground">
                    {t(bp.flowPreviewKey, bp.flowPreviewFallback)}
                  </div>
                  <div className="mt-auto flex items-center justify-end pt-1">
                    <Button
                      size="xs"
                      variant={isDeployed ? 'outline' : 'secondary'}
                      disabled={offline}
                      onClick={() => openBlueprint(bp)}
                    >
                      <Sparkles className="size-3" aria-hidden />
                      {isDeployed
                        ? t('pelago.pipelines.deployCopy', 'Create another')
                        : t('pelago.pipelines.useBlueprint', 'Use this template')}
                    </Button>
                  </div>
                </div>
              </article>
            )
          })}

          {onNewPipeline ? (
            <article className="pelago-empty-stage flex flex-col justify-between gap-3 rounded-xl border border-border/85 p-4">
              <div className="space-y-2">
                <div className="flex items-center gap-2">
                  <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                    <Plus className="size-4" aria-hidden />
                  </span>
                  <h3 className="text-xs font-semibold tracking-tight text-foreground">
                    {t('pelago.pipelines.composeCustomTitle', 'Start from scratch')}
                  </h3>
                </div>
                <p className="text-2xs leading-relaxed text-muted-foreground">
                  {t(
                    'pelago.pipelines.composeCustomDesc',
                    'Set the steps yourself: who goes first, who works at the same time, what gets checked and where you approve. You can also import a workflow file someone shared.'
                  )}
                </p>
              </div>
              <div className="mt-auto flex flex-wrap items-center justify-end gap-1.5 pt-1">
                {onOpenImport ? (
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    disabled={offline}
                    onClick={onOpenImport}
                  >
                    <Upload className="size-3" aria-hidden />
                    <span>{t('pelago.pipelines.importJson', 'Import file')}</span>
                  </Button>
                ) : null}
                <Button type="button" size="xs" disabled={offline} onClick={onNewPipeline}>
                  <Plus className="size-3" aria-hidden />
                  <span>{t('pelago.pipelines.newPipeline', 'New Workflow')}</span>
                </Button>
              </div>
            </article>
          ) : null}
        </div>
      </div>

      <PelagoPipelineBlueprintDeployDialog
        selectedBp={selectedBp}
        missingRole={missingRole ? t(missingRole.labelKey, missingRole.labelFallback) : null}
        bots={bots}
        roleBindings={roleBindings}
        enabledPeers={enabledPeers}
        effectivePeerId={effectivePeerId}
        workspaceOptions={workspaceOptions}
        effectiveWorktreeId={effectiveWorktreeId}
        target={target}
        deployMode={deployMode}
        offline={offline}
        onChangeRoleBinding={(slotId, val) =>
          setRoleBindings((prev) => ({ ...prev, [slotId]: val }))
        }
        onChangePeerId={setSelectedPeerId}
        onChangeWorktreeId={setSelectedWorktreeId}
        onClose={closeDialog}
        onDeploy={(runImmediately) => void handleDeploy(runImmediately)}
      />
    </>
  )
}

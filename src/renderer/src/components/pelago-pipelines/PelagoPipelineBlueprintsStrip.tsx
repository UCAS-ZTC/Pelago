// 1-Click SOP Pipeline Blueprints strip + role & A2A peer binding deployment dialog.
import { useRef, useState } from 'react'
import { AlertTriangle, Loader2, Play, Sparkles, Workflow } from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { runWithFinally } from '@/lib/run-with-finally'
import type { Bot } from '../../../../shared/bot-types'
import type { PelagoA2aPeerConfig } from '../../../../shared/pelago-a2a/pelago-a2a-contract'
import type { PelagoPipelineDefinition } from '../../../../shared/ztc-bots/pelago-pipeline-contract'
import { extractPipelineInputVariables } from '../../../../shared/ztc-bots/pelago-pipeline-input-vars'
import { departmentAccentBarClass } from '../pelago-org/pelago-org-display'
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

export function PelagoPipelineBlueprintsStrip({
  bots,
  existingIds,
  a2aPeers,
  target,
  offline,
  onA2aDialogOpenChange,
  onRunPipeline,
  onDeployed
}: {
  bots: readonly Bot[]
  existingIds: ReadonlySet<string>
  a2aPeers?: readonly PelagoA2aPeerConfig[]
  target: PelagoPipelinesRpcTarget
  offline: boolean
  onA2aDialogOpenChange?: (open: boolean) => void
  onRunPipeline?: (pipeline: PelagoPipelineDefinition) => void
  onDeployed: (pipelineId: string, runId?: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  const [selectedBp, setSelectedBp] = useState<PelagoPipelineBlueprint | null>(null)
  const [roleBindings, setRoleBindings] = useState<Record<string, string>>({})
  const [selectedPeerId, setSelectedPeerId] = useState<string>('')
  const [deployMode, setDeployMode] = useState<'create' | 'run' | null>(null)
  const deployingRef = useRef(false)
  const deploying = deployMode !== null

  const enabledPeers = (a2aPeers ?? []).filter((p) => p.enabled)
  const effectivePeerId =
    selectedPeerId && enabledPeers.some((p) => p.peerId === selectedPeerId)
      ? selectedPeerId
      : (enabledPeers[0]?.peerId ?? '')

  const closeDialog = () => {
    if (deployingRef.current) {
      return
    }
    setSelectedBp(null)
    setSelectedPeerId('')
    onA2aDialogOpenChange?.(false)
  }

  const forceCloseDialog = () => {
    setSelectedBp(null)
    setSelectedPeerId('')
    onA2aDialogOpenChange?.(false)
  }

  const openBlueprint = (bp: PelagoPipelineBlueprint) => {
    setRoleBindings(matchBlueprintRolesToBots(bp, bots))
    setSelectedPeerId('')
    setSelectedBp(bp)
    onA2aDialogOpenChange?.(Boolean(bp.requiresA2aPeer))
  }

  const handleDeploy = async (runImmediately: boolean) => {
    if (!selectedBp || deployingRef.current) {
      return
    }
    if (runImmediately && selectedBp.requiresA2aPeer && !effectivePeerId) {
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
              enabled: true,
              rootNode: bp.buildRootNode(bindings),
              ...(bp.defaultSchedule ? { schedule: bp.defaultSchedule } : {}),
              maxTotalCostUsd: 2
            },
            target
          )
        } catch (err) {
          toast.error(
            err instanceof Error
              ? err.message
              : t('pelago.pipelines.saveFailed', 'Failed to save pipeline.')
          )
          return
        }
        if (saved.proposed) {
          toast.info(
            t(
              'pelago.pipelines.proposedNotice',
              'Pipeline queued for Owner approval under governance policy.'
            )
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
              t('pelago.pipelines.bpDeployed', 'Deployed SOP blueprint "{{name}}".', {
                name: title
              })
            )
            forceCloseDialog()
            onDeployed(pid)
            onRunPipeline(saved.pipeline)
            return
          }
          try {
            const started = await startPelagoPipelineRun({ pipelineId: pid, input: {} }, target)
            toast.success(
              t('pelago.pipelines.bpDeployedAndRun', 'Deployed and started "{{name}}".', {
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
          t('pelago.pipelines.bpDeployed', 'Deployed SOP blueprint "{{name}}".', { name: title })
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
      <div className="@container">
        <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,17rem),1fr))] gap-2.5">
        {PELAGO_PIPELINE_BLUEPRINTS.map((bp) => {
          const isDeployed = existingIds.has(bp.id)
          return (
            <article
              key={bp.id}
              className="flex flex-col overflow-hidden rounded-xl border border-border/80 bg-card shadow-xs transition-colors hover:border-primary/40"
            >
              <div className={cn('h-1 w-full', departmentAccentBarClass(bp.accentToken))} />
              <div className="flex flex-1 flex-col gap-2 p-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-1.5">
                    <Workflow className="size-3.5 shrink-0 text-primary" aria-hidden />
                    <h3 className="truncate text-xs font-semibold text-foreground">
                      {t(bp.titleKey, bp.titleFallback)}
                    </h3>
                  </div>
                  {isDeployed ? (
                    <Badge variant="secondary">
                      <span>{t('pelago.pipelines.deployed', 'Deployed')}</span>
                    </Badge>
                  ) : null}
                </div>
                <p className="line-clamp-2 text-2xs leading-relaxed text-muted-foreground">
                  {t(bp.summaryKey, bp.summaryFallback)}
                </p>
                <div className="rounded-md border border-border/70 bg-muted/25 px-2 py-1.5 font-mono text-3xs text-muted-foreground">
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
                      ? t('pelago.pipelines.deployCopy', 'Deploy Copy')
                      : t('pelago.pipelines.useBlueprint', 'Use Blueprint')}
                  </Button>
                </div>
              </div>
            </article>
          )
        })}
        </div>
      </div>

      <Dialog open={selectedBp !== null} onOpenChange={(open) => !open && !deploying && closeDialog()}>
        <DialogContent size="form" busy={deploying}>
          <DialogHeader>
            <DialogTitle>
              {selectedBp ? t(selectedBp.titleKey, selectedBp.titleFallback) : ''}
            </DialogTitle>
            <DialogDescription>
              {t(
                'pelago.pipelines.bpDialogDesc',
                'Review auto-matched employee bindings before creating this SOP pipeline.'
              )}
            </DialogDescription>
          </DialogHeader>
          {selectedBp ? (
            <div className="flex flex-col gap-3 py-2">
              <div className="rounded-lg border border-border/70 bg-muted/25 px-3 py-2 font-mono text-2xs text-foreground">
                {t(selectedBp.flowPreviewKey, selectedBp.flowPreviewFallback)}
              </div>
              <div className="flex flex-col gap-2">
                {selectedBp.roles.map((slot) => (
                  <div
                    key={slot.slotId}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/60 px-3 py-2"
                  >
                    <span className="text-xs font-medium text-foreground">
                      {t(slot.labelKey, slot.labelFallback)}
                    </span>
                    <Select
                      value={roleBindings[slot.slotId] ?? '$chief'}
                      onValueChange={(val) =>
                        setRoleBindings((prev) => ({ ...prev, [slot.slotId]: val }))
                      }
                    >
                      <SelectTrigger size="sm" density="compact" className="w-full min-w-[11rem] max-w-60">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="$chief">
                          {t('pelago.pipelines.targetChief', '$chief (Chief of Staff)')}
                        </SelectItem>
                        <SelectItem value="$manager">
                          {t('pelago.pipelines.targetManager', '$manager (Manager)')}
                        </SelectItem>
                        {bots.map((bot) => (
                          <SelectItem key={bot.id} value={bot.id}>
                            {bot.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                ))}
                {selectedBp.requiresA2aPeer ? (
                  enabledPeers.length > 0 ? (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/60 px-3 py-2">
                      <span className="text-xs font-medium text-foreground">
                        {t('pelago.pipelines.bpA2aPeerLabel', 'Remote A2A Peer')}
                      </span>
                      <Select value={effectivePeerId} onValueChange={setSelectedPeerId}>
                        <SelectTrigger size="sm" density="compact" className="w-full min-w-[11rem] max-w-60">
                          <SelectValue
                            placeholder={t('pelago.pipelines.pickA2aPeer', 'Select A2A peer...')}
                          />
                        </SelectTrigger>
                        <SelectContent>
                          {enabledPeers.map((peer) => (
                            <SelectItem key={peer.peerId} value={peer.peerId}>
                              {peer.name} ({peer.peerId})
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  ) : (
                    <div className="flex items-start gap-2 rounded-lg border border-[var(--status-warning-border)] bg-[var(--status-warning-background)] px-3 py-2 text-3xs text-foreground">
                      <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                      <span>
                        {t(
                          'pelago.pipelines.bpNoA2aPeers',
                          'No enabled A2A peers registered on this host yet. You can create the blueprint now and bind a peer after configuring Cross-Team A2A.'
                        )}
                      </span>
                    </div>
                  )
                ) : null}
              </div>
            </div>
          ) : null}
          <DialogFooter>
            <Button variant="ghost" size="sm" disabled={deploying} onClick={closeDialog}>
              {t('pelago.common.cancel', 'Cancel')}
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={deploying || offline}
              onClick={() => void handleDeploy(false)}
            >
              {deployMode === 'create' ? (
                <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden />
              ) : null}
              {t('pelago.pipelines.createOnly', 'Create Pipeline')}
            </Button>
            <Button
              size="sm"
              disabled={
                deploying || offline || Boolean(selectedBp?.requiresA2aPeer && !effectivePeerId)
              }
              onClick={() => void handleDeploy(true)}
            >
              {deployMode === 'run' ? (
                <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden />
              ) : (
                <Play className="size-3.5" aria-hidden />
              )}
              {t('pelago.pipelines.createAndRun', 'Create & Run Now')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}

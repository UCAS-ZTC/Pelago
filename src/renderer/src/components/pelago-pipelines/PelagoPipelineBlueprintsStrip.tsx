// 1-Click SOP Pipeline Blueprints strip + role-binding deployment dialog.
import { useState } from 'react'
import { Play, Sparkles, Workflow } from 'lucide-react'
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
  target,
  offline,
  onDeployed
}: {
  bots: readonly Bot[]
  existingIds: ReadonlySet<string>
  target: PelagoPipelinesRpcTarget
  offline: boolean
  onDeployed: (pipelineId: string, runId?: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  const [selectedBp, setSelectedBp] = useState<PelagoPipelineBlueprint | null>(null)
  const [roleBindings, setRoleBindings] = useState<Record<string, string>>({})
  const [deploying, setDeploying] = useState(false)

  const openBlueprint = (bp: PelagoPipelineBlueprint) => {
    setRoleBindings(matchBlueprintRolesToBots(bp, bots))
    setSelectedBp(bp)
  }

  const handleDeploy = async (runImmediately: boolean) => {
    if (!selectedBp || deploying) {
      return
    }
    setDeploying(true)
    const bp = selectedBp
    const title = t(bp.titleKey, bp.titleFallback)
    const summary = t(bp.summaryKey, bp.summaryFallback)
    await runWithFinally(
      async () => {
        try {
          const saved = await upsertPelagoPipeline(
            {
              pipelineId: existingIds.has(bp.id) ? undefined : bp.id,
              name: title,
              description: summary,
              enabled: true,
              rootNode: bp.buildRootNode(roleBindings),
              maxTotalCostUsd: 2
            },
            target
          )
          if (saved.proposed) {
            toast.info(
              t(
                'pelago.pipelines.proposedNotice',
                'Pipeline queued for Owner approval under governance policy.'
              )
            )
            setSelectedBp(null)
            return
          }
          const pid = saved.pipeline?.pipelineId ?? bp.id
          if (runImmediately && saved.pipeline) {
            const started = await startPelagoPipelineRun({ pipelineId: pid, input: {} }, target)
            toast.success(
              t('pelago.pipelines.bpDeployedAndRun', 'Deployed and started "{{name}}".', {
                name: title
              })
            )
            setSelectedBp(null)
            onDeployed(pid, started.run.runId)
          } else {
            toast.success(
              t('pelago.pipelines.bpDeployed', 'Deployed SOP blueprint "{{name}}".', {
                name: title
              })
            )
            setSelectedBp(null)
            onDeployed(pid)
          }
        } catch (err) {
          toast.error(
            err instanceof Error
              ? err.message
              : t('pelago.pipelines.saveFailed', 'Failed to save pipeline.')
          )
        }
      },
      () => setDeploying(false)
    )
  }

  return (
    <>
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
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

      <Dialog open={selectedBp !== null} onOpenChange={(open) => !open && setSelectedBp(null)}>
        <DialogContent size="form">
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
                      <SelectTrigger size="sm" density="compact" className="w-52">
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
              </div>
            </div>
          ) : null}
          <DialogFooter>
            <Button variant="ghost" size="sm" onClick={() => setSelectedBp(null)}>
              {t('pelago.common.cancel', 'Cancel')}
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={deploying || offline}
              onClick={() => void handleDeploy(false)}
            >
              {t('pelago.pipelines.createOnly', 'Create Pipeline')}
            </Button>
            <Button
              size="sm"
              disabled={deploying || offline}
              onClick={() => void handleDeploy(true)}
            >
              <Play className="size-3.5" aria-hidden />
              {t('pelago.pipelines.createAndRun', 'Create & Run Now')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}

// Post-deployment 1-click activation dialog: run first starter pipeline or arm daily morning briefing.
import { useEffect, useRef, useState } from 'react'
import { CalendarClock, Check, FolderGit2, Loader2, Play, Sparkles } from 'lucide-react'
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
import { useTranslate } from '@/i18n/use-translate'
import { runWithFinally } from '@/lib/run-with-finally'
import { useAppStore } from '@/store/index'
import {
  fetchPelagoDesktopBriefingStatus,
  savePelagoGovernanceSettings,
  type PelagoOrgRpcTarget
} from '../pelago-org/pelago-org-client'
import { startPelagoPipelineRun } from '../pelago-pipelines/pelago-pipelines-client'
import { BLUEPRINT_STARTER_PIPELINES } from './pelago-blueprint-starter-pipelines'
import type { BlueprintDeployResult } from './pelago-company-blueprint-runner'
import type { PelagoCompanyBlueprint } from './pelago-company-blueprints'

function targetIdentity(target: PelagoOrgRpcTarget): string {
  return target.kind === 'environment' ? `env:${target.environmentId}` : 'local'
}

export function PelagoBlueprintActivatedDialog({
  blueprint,
  result,
  target,
  offline,
  onClose,
  onOrgChanged
}: {
  blueprint: PelagoCompanyBlueprint | null
  result: BlueprintDeployResult | null
  target: PelagoOrgRpcTarget
  offline?: boolean
  onClose: () => void
  onOrgChanged: () => Promise<void>
}): React.JSX.Element {
  const t = useTranslate()
  const [runningStarter, setRunningStarter] = useState(false)
  const [armingBriefing, setArmingBriefing] = useState(false)
  const [briefingArmed, setBriefingArmed] = useState(false)
  const [armedTimeLabel, setArmedTimeLabel] = useState('09:00')
  const mountedRef = useRef(true)
  const targetKey = targetIdentity(target)
  const sessionKey = `${targetKey}:${blueprint?.id ?? ''}:${result ? result.deployedPipelineIds.join(',') : ''}`
  const sessionKeyRef = useRef(sessionKey)
  const [prevSessionKey, setPrevSessionKey] = useState(sessionKey)
  if (prevSessionKey !== sessionKey) {
    setPrevSessionKey(sessionKey)
    setBriefingArmed(false)
    setArmedTimeLabel('09:00')
  }

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  useEffect(() => {
    sessionKeyRef.current = sessionKey
  }, [sessionKey])

  const open = blueprint !== null && result !== null
  const firstPipelineId = result?.deployedPipelineIds?.[0] ?? null
  const firstPipelineSpec =
    blueprint && firstPipelineId
      ? BLUEPRINT_STARTER_PIPELINES[blueprint.id]?.find((p) => p.pipelineId === firstPipelineId)
      : null
  const firstPipelineName = firstPipelineSpec
    ? t(firstPipelineSpec.nameKey, firstPipelineSpec.nameFallback)
    : null

  const handleRunFirstPipeline = async () => {
    if (!firstPipelineId || runningStarter || offline) {
      return
    }
    const startedSession = sessionKeyRef.current
    setRunningStarter(true)
    await runWithFinally(
      async () => {
        try {
          // Omit explicit worktreeId so `pelago.pipelines.run` cleanly inherits the pipeline's saved `defaultWorktreeId`.
          await startPelagoPipelineRun({ pipelineId: firstPipelineId }, target)
          if (!mountedRef.current || sessionKeyRef.current !== startedSession) {
            return
          }
          toast.success(
            t(
              'pelago.blueprints.activated.runStartedToast',
              'Started “{{name}}”. Watch live progress on Home Briefing.',
              { name: firstPipelineName ?? firstPipelineId }
            )
          )
          setBriefingArmed(false)
          useAppStore.getState().setZtcDashboardSection('cards')
          onClose()
        } catch (err) {
          if (mountedRef.current && sessionKeyRef.current === startedSession) {
            toast.error(
              err instanceof Error
                ? err.message
                : t('pelago.blueprints.activated.runFailedToast', 'Could not start starter workflow.')
            )
          }
        }
      },
      () => {
        if (mountedRef.current) {
          setRunningStarter(false)
        }
      }
    )
  }

  const handleEnableDailyBriefing = async () => {
    if (armingBriefing || briefingArmed || offline) {
      return
    }
    const startedSession = sessionKeyRef.current
    setArmingBriefing(true)
    await runWithFinally(
      async () => {
        try {
          // Preserve any user-customized schedule time/options rather than overwriting with 09:00.
          const current = await fetchPelagoDesktopBriefingStatus(target).catch(() => null)
          const existingSchedule = current?.schedule
          const dailyTime = existingSchedule?.dailyTime ?? '09:00'
          await savePelagoGovernanceSettings(
            {
              operatingDigestSchedule: {
                dailyEnabled: true,
                dailyTime,
                catchUpMissed: existingSchedule?.catchUpMissed ?? true,
                pinGenerated: existingSchedule?.pinGenerated ?? true
              }
            },
            target
          )
          if (!mountedRef.current || sessionKeyRef.current !== startedSession) {
            return
          }
          setArmedTimeLabel(dailyTime)
          setBriefingArmed(true)
          await onOrgChanged().catch(() => undefined)
          if (mountedRef.current && sessionKeyRef.current === startedSession) {
            toast.success(
              t(
                'pelago.blueprints.activated.briefingArmedToastTime',
                'Enabled daily {{time}} desktop morning briefing (with automatic wake catch-up).',
                { time: dailyTime }
              )
            )
          }
        } catch (err) {
          if (mountedRef.current && sessionKeyRef.current === startedSession) {
            toast.error(
              err instanceof Error
                ? err.message
                : t('pelago.digest.schedule.saveFailed', 'Failed to save scheduled briefing settings.')
            )
          }
        }
      },
      () => {
        if (mountedRef.current) {
          setArmingBriefing(false)
        }
      }
    )
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && !runningStarter && !armingBriefing) {
          setBriefingArmed(false)
          onClose()
        }
      }}
    >
      <DialogContent
        size="form"
        busy={runningStarter || armingBriefing}
        data-pelago-blueprint-activated-dialog=""
      >
        <DialogHeader>
          <DialogTitle>
            <span className="flex items-center gap-2">
              <Sparkles className="size-4 shrink-0 text-primary" aria-hidden />
              <span className="min-w-0 break-words">
                {blueprint
                  ? t('pelago.blueprints.activated.title', '“{{name}}” is ready — activate in 1 click', {
                      name: t(blueprint.titleKey, blueprint.titleFallback)
                    })
                  : null}
              </span>
            </span>
          </DialogTitle>
          <DialogDescription>
            {firstPipelineId
              ? t(
                  'pelago.blueprints.activated.desc',
                  'Departments, employees, and starter workflows are wired up. Kick off your first live run or turn on automatic daily morning briefings right now.'
                )
              : t(
                  'pelago.blueprints.activated.descNoPipelines',
                  'Your departments and team are ready. Enable automatic daily morning briefings or jump straight to Home Briefing.'
                )}
          </DialogDescription>
        </DialogHeader>

        {result ? (
          <div className="space-y-3 py-1">
            <div className="flex flex-wrap gap-1.5">
              <Badge variant="secondary">
                {t('pelago.blueprints.activated.deptsPill', '{{count}} unit(s) ready', {
                  count: result.createdCount + result.skippedCount
                })}
              </Badge>
              {result.createdBotsCount + result.skippedBotsCount > 0 ? (
                <Badge variant="secondary">
                  {t('pelago.blueprints.activated.botsPill', '{{count}} employee(s) ready', {
                    count: result.createdBotsCount + result.skippedBotsCount
                  })}
                </Badge>
              ) : null}
              {result.deployedPipelineIds.length > 0 ? (
                <Badge variant="secondary">
                  {t('pelago.blueprints.activated.pipelinesPill', '{{count}} workflow(s) ready', {
                    count: result.deployedPipelineIds.length
                  })}
                </Badge>
              ) : null}
              {result.boundWorkspaceName ? (
                <Badge variant="outline" className="max-w-full" data-pelago-blueprint-bound-workspace="">
                  <FolderGit2 className="size-3 shrink-0 text-primary" aria-hidden />
                  <span className="truncate">
                    {t('pelago.blueprints.activated.boundRepoPill', 'Linked: {{name}}', {
                      name: result.boundWorkspaceName
                    })}
                  </span>
                </Badge>
              ) : null}
            </div>

            <div className="grid grid-cols-1 gap-2">
              {firstPipelineId ? (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-primary/30 bg-primary/5 p-3">
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-semibold text-foreground">
                      {t('pelago.blueprints.activated.runFirstTitle', 'Run first starter workflow now')}
                    </div>
                    <p className="break-words text-2xs text-muted-foreground">
                      {firstPipelineName}
                      {result.boundWorkspaceName ? ` · ${result.boundWorkspaceName}` : ''}
                    </p>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    data-pelago-blueprint-run-first=""
                    disabled={offline || runningStarter}
                    onClick={() => void handleRunFirstPipeline()}
                  >
                    {runningStarter ? (
                      <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden />
                    ) : (
                      <Play className="size-3.5" aria-hidden />
                    )}
                    <span>{t('pelago.blueprints.activated.runFirstBtn', 'Run now')}</span>
                  </Button>
                </div>
              ) : null}

              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-muted/20 p-3">
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-semibold text-foreground">
                    {t(
                      'pelago.blueprints.activated.briefingTitle',
                      'Enable daily morning executive briefing (09:00)'
                    )}
                  </div>
                  <p className="text-2xs text-muted-foreground">
                    {t(
                      'pelago.blueprints.activated.briefingHint',
                      'Auto-generates a pinned desktop briefing card every morning (catches up on wake).'
                    )}
                  </p>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant={briefingArmed ? 'secondary' : 'outline'}
                  data-pelago-blueprint-enable-briefing=""
                  disabled={offline || armingBriefing || briefingArmed}
                  onClick={() => void handleEnableDailyBriefing()}
                >
                  {armingBriefing ? (
                    <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden />
                  ) : briefingArmed ? (
                    <Check className="size-3.5 text-status-success" aria-hidden />
                  ) : (
                    <CalendarClock className="size-3.5 text-primary" aria-hidden />
                  )}
                  <span>
                    {briefingArmed
                      ? t('pelago.blueprints.activated.briefingArmedBtnTime', 'Enabled ({{time}})', {
                          time: armedTimeLabel
                        })
                      : t('pelago.blueprints.activated.briefingBtn', 'Enable 09:00 briefing')}
                  </span>
                </Button>
              </div>
            </div>
          </div>
        ) : null}

        <DialogFooter>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={runningStarter || armingBriefing}
            onClick={() => {
              setBriefingArmed(false)
              onClose()
            }}
          >
            {t('pelago.common.done', 'Done')}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={runningStarter || armingBriefing}
            onClick={() => {
              setBriefingArmed(false)
              useAppStore.getState().setZtcDashboardSection('cards')
              onClose()
            }}
          >
            {t('pelago.blueprints.activated.goHomeBtn', 'Go to Briefing')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

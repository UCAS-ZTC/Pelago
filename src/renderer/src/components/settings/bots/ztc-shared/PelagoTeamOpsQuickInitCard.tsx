// Opt-in dismissible card to initialize starter Shared Instructions + lightweight Daily Executive Briefing.
import React, { useState } from 'react'
import { Loader2, Sparkles, X } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { i18n } from '@/i18n/i18n'
import { useTranslate } from '@/i18n/use-translate'
import { ownBotHost } from '@/lib/bot-hosts'
import { runWithFinally } from '@/lib/run-with-finally'
import {
  applyTeamOpsQuickInit,
  isTeamOpsQuickInitEligible
} from '../../../../../../shared/ztc-bots/pelago-team-ops-quick-init'
import type { PelagoOperatingDigestScheduleInput } from '../../../../../../shared/ztc-bots/ztc-shared-defaults-schema'
import { savePelagoGovernanceSettings, type PelagoOrgRpcTarget } from '../../../pelago-org/pelago-org-client'
import {
  readTeamOpsQuickInitDismissed,
  writeTeamOpsQuickInitDismissed
} from '../../../ztc-dashboard/pelago-dashboard-session-storage'
import { saveZtcSharedSoul, type ZtcSharedRuntimeTarget } from './ztc-shared-bot-client'

export function PelagoTeamOpsQuickInitCard({
  hostId,
  target,
  soul,
  soulSignature,
  schedule,
  offline = false,
  onApplied
}: {
  hostId: string
  target?: ZtcSharedRuntimeTarget
  soul: string | null | undefined
  soulSignature?: string
  schedule: PelagoOperatingDigestScheduleInput | null | undefined
  offline?: boolean
  onApplied?: (result: {
    soulText: string
    soulSignature?: string
    schedule: PelagoOperatingDigestScheduleInput
  }) => void | Promise<void>
}): React.JSX.Element | null {
  const t = useTranslate()
  const [dismissed, setDismissed] = useState(() => readTeamOpsQuickInitDismissed(hostId))
  const [prevHostId, setPrevHostId] = useState(hostId)
  if (prevHostId !== hostId) {
    setPrevHostId(hostId)
    setDismissed(readTeamOpsQuickInitDismissed(hostId))
  }
  const [applying, setApplying] = useState(false)

  if (dismissed || offline || !isTeamOpsQuickInitEligible({ soul, schedule })) {
    return null
  }

  const handleDismiss = (): void => {
    writeTeamOpsQuickInitDismissed(hostId, true)
    setDismissed(true)
  }

  const handleQuickInit = async (): Promise<void> => {
    if (applying || offline) {
      return
    }
    setApplying(true)
    await runWithFinally(
      async () => {
        try {
          let nextSoulSignature = soulSignature
          const locale = i18n.resolvedLanguage || i18n.language || 'en'
          const result = await applyTeamOpsQuickInit({
            soul,
            soulSignature,
            schedule,
            locale,
            saveSoul: async (text, expectedSig) => {
              const saved = await saveZtcSharedSoul(text, expectedSig, target)
              if ('ok' in saved && !saved.ok) {
                throw new Error(
                  t(
                    'ztc.shared.soulConflictPreserved',
                    'SOUL.md changed on disk. Your draft was preserved — choose Overwrite or Reload.'
                  )
                )
              }
              if ('soulSignature' in saved) {
                nextSoulSignature = saved.soulSignature
              }
            },
            saveSchedule: async (nextSchedule) => {
              const orgTarget: PelagoOrgRpcTarget =
                target && target.kind === 'environment'
                  ? { kind: 'environment', environmentId: target.environmentId }
                  : ownBotHost().target
              await savePelagoGovernanceSettings({ operatingDigestSchedule: nextSchedule }, orgTarget)
            }
          })
          if (result.applied) {
            await onApplied?.({
              soulText: result.soulText,
              soulSignature: nextSoulSignature,
              schedule: result.schedule
            })
            toast.success(
              t(
                'w35.quickInit.appliedToast',
                'Team ops baseline initialized: starter guidelines saved and quiet Daily Briefing enabled.'
              )
            )
          }
        } catch (err: unknown) {
          toast.error(
            err instanceof Error
              ? err.message
              : t('w35.quickInit.failedToast', 'Could not initialize team operations baseline.')
          )
        }
      },
      () => setApplying(false)
    )
  }

  return (
    <section
      data-pelago-team-ops-quick-init=""
      aria-label={t('w35.quickInit.title', 'One-Click Team Ops Baseline')}
      className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-primary/25 bg-primary/[0.04] px-4 py-3 pelago-surface-card"
    >
      <div className="flex min-w-0 flex-1 items-start gap-2.5">
        <Sparkles className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
        <div className="min-w-0 space-y-0.5">
          <h3 className="text-xs font-semibold text-foreground">
            {t('w35.quickInit.title', 'One-Click Team Ops Baseline')}
          </h3>
          <p className="text-2xs leading-relaxed text-muted-foreground">
            {t(
              'w35.quickInit.desc',
              'Optional setup: populate an editable starter guideline in Shared Instructions and enable a quiet Daily Executive Briefing (HEARTBEAT_OK suppressed when nothing needs attention).'
            )}
          </p>
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        <Button
          type="button"
          size="xs"
          data-pelago-team-ops-quick-init-apply=""
          disabled={applying || offline}
          onClick={() => void handleQuickInit()}
        >
          {applying ? (
            <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden />
          ) : (
            <Sparkles className="size-3.5" aria-hidden />
          )}
          <span>{t('w35.quickInit.action', 'Initialize Baseline')}</span>
        </Button>
        <Button
          type="button"
          size="icon-xs"
          variant="ghost"
          data-pelago-team-ops-quick-init-dismiss=""
          disabled={applying}
          aria-label={t('w35.quickInit.dismiss', 'Dismiss')}
          title={t('w35.quickInit.dismiss', 'Dismiss')}
          onClick={handleDismiss}
        >
          <X className="size-3.5" aria-hidden />
        </Button>
      </div>
    </section>
  )
}

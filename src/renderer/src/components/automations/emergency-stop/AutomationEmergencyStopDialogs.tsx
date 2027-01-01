// Stop-all and Resume confirmation dialogs for the global automation emergency stop switch.
import React, { useId, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { DialogCancel } from '@/components/ui/dialog-parts'
import { useTranslate } from '@/i18n/use-translate'
import { heldItemWords } from './held-item-words'
import type {
  AutomationEmergencyStopStatusResponse,
  EmergencyStopResumeMode
} from '../../../../../shared/automations/automation-emergency-stop'

export function AutomationEmergencyStopConfirmDialog({
  open,
  busy,
  ownRunsGoOn = false,
  onOpenChange,
  onConfirm
}: {
  open: boolean
  busy: boolean
  /** Something the owner started by hand is at work. */
  ownRunsGoOn?: boolean
  onOpenChange: (open: boolean) => void
  onConfirm: (options: { stopRunning: boolean }) => Promise<void> | void
}): React.JSX.Element {
  const t = useTranslate()
  const checkboxId = useId()
  const [stopRunning, setStopRunning] = useState(true)

  const handleOpenChange = (next: boolean): void => {
    if (!next) {
      setStopRunning(true)
    }
    onOpenChange(next)
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent
        size="confirm"
        busy={busy}
        initialFocus="cancel"
        data-emergency-stop-confirm-dialog=""
      >
        <DialogHeader>
          <DialogTitle>
            {t('automations.emergencyStop.stopDialogTitle', 'Stop all automatic runs?')}
          </DialogTitle>
          <DialogDescription>
            {t(
              'automations.emergencyStop.stopDialogBody',
              'This stops scheduled tasks, event triggers, automatic workflows, scheduled briefings, and other background automation. Your own chats and tasks you hand off directly keep working, and each task keeps its own on/off setting.'
            )}
          </DialogDescription>
        </DialogHeader>
        <div className="flex items-start gap-2.5 pt-1">
          <Checkbox
            id={checkboxId}
            checked={stopRunning}
            disabled={busy}
            onCheckedChange={(checked) => setStopRunning(checked === true)}
          />
          <label
            htmlFor={checkboxId}
            className="cursor-pointer text-[13px] leading-snug text-foreground select-none"
          >
            {t(
              'automations.emergencyStop.alsoStopRunningLabel',
              'Also stop automatic runs currently in progress'
            )}
          </label>
        </div>
        {ownRunsGoOn && stopRunning ? (
          <p data-emergency-stop-own-runs="" className="text-xs text-muted-foreground">
            {t('automations.emergencyStop.ownRunsGoOn', 'Runs you started yourself keep going.')}
          </p>
        ) : null}
        <DialogFooter>
          <DialogCancel disabled={busy} />
          <Button
            type="button"
            variant="destructive"
            size="sm"
            disabled={busy}
            data-emergency-stop-confirm-button=""
            onClick={() => void onConfirm({ stopRunning })}
          >
            {t('automations.emergencyStop.stopConfirmAction', 'Stop all')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function AutomationEmergencyResumeConfirmDialog({
  open,
  busy,
  status,
  onOpenChange,
  onConfirm
}: {
  open: boolean
  busy: boolean
  status: AutomationEmergencyStopStatusResponse | null
  onOpenChange: (open: boolean) => void
  onConfirm: (options: { resumeHeldMode: EmergencyStopResumeMode }) => Promise<void> | void
}): React.JSX.Element {
  const t = useTranslate()
  const heldCount = status?.heldCount ?? 0
  const heldEventsCount = status?.heldEventsCount ?? 0
  const heldOnceCount = status?.heldOnceCount ?? 0
  const items = status?.heldItems ?? []

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="confirm" busy={busy} data-emergency-resume-dialog="">
        <DialogHeader>
          <DialogTitle>
            {t('automations.emergencyStop.resumeDialogTitle', 'Resume automatic runs?')}
          </DialogTitle>
          <DialogDescription>
            {t(
              'automations.emergencyStop.resumeDialogBody',
              'Every task will return to its previous on/off state. Repeating schedules will wait for their next normal time and will not catch up missed runs.'
            )}
          </DialogDescription>
        </DialogHeader>
        {heldCount > 0 ? (
          <div
            data-emergency-resume-held-summary=""
            className="flex flex-col gap-2 rounded-lg border border-border bg-muted/40 px-3 py-2.5 text-xs text-foreground"
          >
            <div className="font-medium">
              {t(
                'automations.emergencyStop.heldCountSummary',
                '{{count}} items arrived while stopped ({{events}} events, {{once}} one-time reminders).',
                {
                  count: heldCount,
                  events: heldEventsCount,
                  once: heldOnceCount,
                  defaultValue_one:
                    '{{count}} item arrived while stopped ({{events}} events, {{once}} one-time reminders).'
                }
              )}
            </div>
            <div className="text-muted-foreground">
              {t(
                'automations.emergencyStop.heldChoiceHint',
                'Choose whether to catch them up one by one or skip them.'
              )}
            </div>
            {items.length > 0 ? (
              <ul
                tabIndex={0}
                aria-label={t('automations.emergencyStop.heldList', 'Kept events and reminders')}
                className="scrollbar-sleek flex max-h-52 flex-col gap-1.5 overflow-y-auto rounded-sm text-2xs text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {items.map((item) => {
                  const { time, subject, detail } = heldItemWords(item, t)
                  return (
                    <li key={item.id} data-emergency-held-item={item.id} className="flex min-w-0 gap-2">
                      <span className="shrink-0 tabular-nums">{time}</span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-foreground" title={subject}>
                          {subject}
                        </span>
                        {detail ? (
                          <span className="block truncate" title={detail}>
                            {detail}
                          </span>
                        ) : null}
                      </span>
                    </li>
                  )
                })}
                {heldCount > items.length ? (
                  <li>
                    {t('automations.emergencyStop.heldMoreCount', '+{{count}} more', {
                      count: heldCount - items.length
                    })}
                  </li>
                ) : null}
              </ul>
            ) : null}
          </div>
        ) : null}
        <DialogFooter>
          <DialogCancel disabled={busy} />
          {heldCount > 0 ? (
            <>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={busy}
                data-emergency-resume-discard=""
                onClick={() => void onConfirm({ resumeHeldMode: 'discard' })}
              >
                {t('automations.emergencyStop.resumeSkipHeld', 'Skip them')}
              </Button>
              <Button
                type="button"
                variant="default"
                size="sm"
                disabled={busy}
                data-emergency-resume-sequential=""
                onClick={() => void onConfirm({ resumeHeldMode: 'sequential' })}
              >
                {t('automations.emergencyStop.resumeCatchUp', 'Catch up one by one')}
              </Button>
            </>
          ) : (
            <Button
              type="button"
              variant="default"
              size="sm"
              disabled={busy}
              data-emergency-resume-confirm=""
              onClick={() => void onConfirm({ resumeHeldMode: 'discard' })}
            >
              {t('automations.emergencyStop.resumeAction', 'Resume')}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

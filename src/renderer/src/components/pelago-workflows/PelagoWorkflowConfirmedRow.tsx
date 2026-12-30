// In-place confirmation receipt showing "You confirmed at HH:MM" with a 10-second Undo action.
import { useEffect, useState } from 'react'
import { Loader2, Undo2 } from 'lucide-react'
import { toast } from 'sonner'
import type { PelagoPipelinesRpcTarget } from '@/components/pelago-pipelines/pelago-pipelines-client'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import {
  undoConfirmedWorkflowDraftHere,
  type WorkflowDraftAnswerRecord
} from './use-workflow-draft-card'

function formatHourMinute(ts: number): string {
  const d = new Date(ts)
  const hh = String(d.getHours()).padStart(2, '0')
  const mm = String(d.getMinutes()).padStart(2, '0')
  return `${hh}:${mm}`
}

export function PelagoWorkflowConfirmedRow({
  record,
  target,
  onUndone,
  onExpired
}: {
  record: WorkflowDraftAnswerRecord
  target: PelagoPipelinesRpcTarget
  onUndone?: () => void
  onExpired?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const [busy, setBusy] = useState(false)
  const [now, setNow] = useState(() => Date.now())
  const deadline = record.undoDeadlineAt ?? 0
  const remainingMs = Math.max(0, deadline - now)
  const remainingSec = Math.ceil(remainingMs / 1_000)
  const canUndo = remainingMs > 0

  useEffect(() => {
    if (deadline <= Date.now()) {
      return undefined
    }
    const tick = setInterval(() => {
      const current = Date.now()
      setNow(current)
      if (current >= deadline) {
        clearInterval(tick)
        onExpired?.()
      }
    }, 500)
    return () => clearInterval(tick)
  }, [deadline, onExpired])

  const time = formatHourMinute(record.confirmedAt ?? now)
  const message = t('pelago.workflows.confirmedAt', 'You confirmed “{{name}}” at {{time}}', {
    name: record.name,
    time
  })

  const handleUndo = (): void => {
    if (busy || !canUndo) {
      return
    }
    setBusy(true)
    void undoConfirmedWorkflowDraftHere(target, record.hostId, record.pipelineId, record.revision)
      .then(() => {
        toast.success(
          t('pelago.workflows.confirmUndoneToast', 'Confirmation undone for “{{name}}”.', {
            name: record.name
          })
        )
        onUndone?.()
      })
      .catch((error: unknown) => {
        toast.error(
          error instanceof Error
            ? error.message
            : t('pelago.workflows.undoFailed', 'Could not undo the confirmation.')
        )
      })
      .finally(() => setBusy(false))
  }

  return (
    <span
      data-workflow-confirmed-receipt={record.pipelineId}
      className="inline-flex flex-wrap items-center gap-2"
    >
      <span>{message}</span>
      {canUndo ? (
        <Button
          type="button"
          size="xs"
          variant="outline"
          disabled={busy}
          onClick={handleUndo}
        >
          {busy ? (
            <Loader2 className="size-3 animate-spin motion-reduce:animate-none" aria-hidden />
          ) : (
            <Undo2 className="size-3" aria-hidden />
          )}
          {t('pelago.workflows.undoConfirmCountdown', 'Undo ({{seconds}}s)', {
            seconds: remainingSec
          })}
        </Button>
      ) : null}
    </span>
  )
}

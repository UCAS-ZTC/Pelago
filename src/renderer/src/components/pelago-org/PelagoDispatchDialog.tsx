// Modal dialog for dispatching a zero-token supervised directive to a Bot.
import { useState } from 'react'
import { Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { useTranslate } from '@/i18n/use-translate'
import { runWithFinally } from '@/lib/run-with-finally'
import { dispatchPelagoDelegation, type PelagoOrgRpcTarget } from './pelago-org-client'

export function PelagoDispatchDialog({
  bot,
  target,
  onClose,
  onDispatched
}: {
  bot: { id: string; name: string } | null
  target: PelagoOrgRpcTarget
  onClose: () => void
  onDispatched: () => Promise<void>
}): React.JSX.Element {
  const t = useTranslate()
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [criteria, setCriteria] = useState('')
  const [timeout, setTimeoutVal] = useState('')
  const [sending, setSending] = useState(false)

  const resetAndClose = () => {
    if (sending) {
      return
    }
    setTitle('')
    setBody('')
    setCriteria('')
    setTimeoutVal('')
    onClose()
  }

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!bot || !title.trim() || !body.trim()) {
      return
    }
    const parsedTimeout = timeout.trim() ? Number.parseInt(timeout.trim(), 10) : undefined
    if (
      parsedTimeout !== undefined &&
      (!Number.isFinite(parsedTimeout) || parsedTimeout < 1 || parsedTimeout > 1440)
    ) {
      toast.error(
        t('ztc.org.supervision.timeoutInvalid', 'Timeout must be between 1 and 1440 minutes.')
      )
      return
    }
    setSending(true)
    await runWithFinally(
      async () => {
        try {
          await dispatchPelagoDelegation(
            {
              toBot: bot.id,
              title: title.trim(),
              body: body.trim(),
              ...(criteria.trim() ? { acceptanceCriteria: criteria.trim() } : {}),
              ...(parsedTimeout !== undefined ? { timeoutMinutes: parsedTimeout } : {})
            },
            target
          )
          toast.success(
            t('ztc.org.dispatchSent', 'Directive dispatched with event-driven supervision.')
          )
          setTitle('')
          setBody('')
          setCriteria('')
          setTimeoutVal('')
          onClose()
          await onDispatched()
        } catch (err) {
          toast.error(
            err instanceof Error ? err.message : t('ztc.org.dispatchFailed', 'Dispatch failed.')
          )
        }
      },
      () => setSending(false)
    )
  }

  return (
    <Dialog open={bot !== null} onOpenChange={(open) => !open && resetAndClose()}>
      <DialogContent size="form" busy={sending}>
        <form onSubmit={(e) => void handleSubmit(e)} className="flex flex-col gap-3">
          <DialogHeader>
            <DialogTitle>
              {t('ztc.org.dispatchDialog.title', 'Dispatch Supervised Directive to {{name}}', {
                name: bot?.name ?? ''
              })}
            </DialogTitle>
            <DialogDescription>
              {t(
                'ztc.org.dispatchDialog.desc',
                'Pelago monitors the execution session with zero polling tokens and notifies you or the superior upon completion, silent stop, crash, or timeout.'
              )}
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-2.5">
            <div className="flex flex-col gap-1">
              <Label htmlFor="pelago-dispatch-title">
                {t('ztc.org.dispatchDialog.titleLabel', 'Task Title')}
              </Label>
              <Input
                id="pelago-dispatch-title"
                autoFocus
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder={t('ztc.org.dispatchDialog.titlePlaceholder', 'Task title')}
              />
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="pelago-dispatch-body">
                {t('ztc.org.dispatchDialog.bodyLabel', 'Directive Details')}
              </Label>
              <Textarea
                id="pelago-dispatch-body"
                rows={4}
                value={body}
                onChange={(e) => setBody(e.target.value)}
                placeholder={t(
                  'ztc.org.dispatchDialog.bodyPlaceholder',
                  'Detailed instructions or goal (e.g., configure shared SOUL and set up PR failure alert rule)...'
                )}
              />
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              <div className="flex flex-col gap-1 sm:col-span-2">
                <Label htmlFor="pelago-dispatch-criteria">
                  {t('ztc.org.dispatchDialog.criteriaLabel', 'Acceptance Criteria (optional)')}
                </Label>
                <Input
                  id="pelago-dispatch-criteria"
                  density="compact"
                  value={criteria}
                  onChange={(e) => setCriteria(e.target.value)}
                  placeholder={t(
                    'ztc.org.dispatchDialog.criteriaPlaceholder',
                    'Acceptance criteria (optional)'
                  )}
                />
              </div>
              <div className="flex flex-col gap-1">
                <Label htmlFor="pelago-dispatch-timeout">
                  {t('ztc.org.dispatchDialog.timeoutLabel', 'Timeout (min)')}
                </Label>
                <Input
                  id="pelago-dispatch-timeout"
                  type="number"
                  min={1}
                  max={1440}
                  density="compact"
                  value={timeout}
                  onChange={(e) => setTimeoutVal(e.target.value)}
                  placeholder="15"
                />
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button type="button" variant="ghost" disabled={sending} onClick={resetAndClose}>
              {t('ztc.cards.cancel', 'Cancel')}
            </Button>
            <Button type="submit" disabled={sending || !title.trim() || !body.trim()}>
              {sending ? <Loader2 className="size-3.5 animate-spin" /> : null}
              <span>{t('ztc.org.dispatchDialog.submit', 'Dispatch Directive')}</span>
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

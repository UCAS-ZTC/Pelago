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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { useTranslate } from '@/i18n/use-translate'
import { preventOutsideDismissWhenDirty } from '@/lib/overlay-interaction/outside-dismiss-guard'
import { runWithFinally } from '@/lib/run-with-finally'
import type { PelagoDelegationNotifyPolicy } from '../../../../shared/ztc-bots/pelago-delegation-contract'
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
  const [batchId, setBatchId] = useState('')
  const [notifyPolicy, setNotifyPolicy] = useState<PelagoDelegationNotifyPolicy>('each')
  const [sending, setSending] = useState(false)

  const resetAndClose = () => {
    if (sending) {
      return
    }
    setTitle('')
    setBody('')
    setCriteria('')
    setTimeoutVal('')
    setBatchId('')
    setNotifyPolicy('each')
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
        t(
          'ztc.org.supervision.timeoutInvalid',
          'The time must be a whole number from 1 to 1440 (minutes).'
        )
      )
      return
    }
    const trimmedBatchId = batchId.trim()
    if (notifyPolicy !== 'each' && !trimmedBatchId) {
      toast.error(
        t(
          'ztc.org.dispatchDialog.batchIdRequired',
          'Enter a batch ID when you choose “Report when all are done” or “Cancel all if one fails”.'
        )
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
              ...(parsedTimeout !== undefined ? { timeoutMinutes: parsedTimeout } : {}),
              ...(trimmedBatchId ? { batchId: trimmedBatchId } : {}),
              ...(notifyPolicy !== 'each' ? { notifyPolicy } : {})
            },
            target
          )
          toast.success(
            t(
              'ztc.org.dispatchSent',
              'Task sent. Pelago tells you when the employee finishes, stops or fails.'
            )
          )
          setTitle('')
          setBody('')
          setCriteria('')
          setTimeoutVal('')
          setBatchId('')
          setNotifyPolicy('each')
          onClose()
          await onDispatched()
        } catch (err) {
          toast.error(
            err instanceof Error ? err.message : t('ztc.org.dispatchFailed', 'The task was not handed over.')
          )
        }
      },
      () => setSending(false)
    )
  }

  return (
    <Dialog open={bot !== null} onOpenChange={(open) => !open && resetAndClose()}>
      <DialogContent
        size="form"
        busy={sending}
        onInteractOutside={preventOutsideDismissWhenDirty(() =>
          Boolean(title.trim() || body.trim() || criteria.trim())
        )}
        className="@container"
      >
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
                'Pelago keeps track of the task. The manager is told when the employee finishes, fails, stops or makes no progress for too long.'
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
            <div className="grid grid-cols-1 gap-2 @lg:grid-cols-3">
              <div className="flex flex-col gap-1 @lg:col-span-2">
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
            <div className="grid grid-cols-1 gap-2 @md:grid-cols-2">
              <div className="flex flex-col gap-1">
                <Label htmlFor="pelago-dispatch-batch">
                  {t('ztc.org.dispatchDialog.batchLabel', 'Batch ID (optional)')}
                </Label>
                <Input
                  id="pelago-dispatch-batch"
                  density="compact"
                  maxLength={64}
                  value={batchId}
                  onChange={(e) => setBatchId(e.target.value)}
                  placeholder={t('ztc.org.dispatchDialog.batchPlaceholder', 'e.g. q4-audit-batch')}
                />
              </div>
              <div className="flex flex-col gap-1">
                <Label htmlFor="pelago-dispatch-policy">
                  {t('ztc.org.dispatchDialog.notifyPolicyLabel', 'Batch Policy')}
                </Label>
                <Select
                  value={notifyPolicy}
                  onValueChange={(val) => {
                    if (val === 'each' || val === 'batch_all' || val === 'fail_fast_cancel') {
                      setNotifyPolicy(val)
                    }
                  }}
                >
                  <SelectTrigger
                    id="pelago-dispatch-policy"
                    className="w-full"
                    size="sm"
                    density="compact"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="each">
                      {t('ztc.org.delegation.notifyPolicies.each', 'Report each one')}
                    </SelectItem>
                    <SelectItem value="batch_all">
                      {t('ztc.org.delegation.notifyPolicies.batch_all', 'Report when all are done')}
                    </SelectItem>
                    <SelectItem value="fail_fast_cancel">
                      {t(
                        'ztc.org.delegation.notifyPolicies.fail_fast_cancel',
                        'Cancel all if one fails'
                      )}
                    </SelectItem>
                  </SelectContent>
                </Select>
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

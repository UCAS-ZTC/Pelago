// What waits for the owner in this matter, at the top of its page. Each line opens the dialog that settles it.
import { useState } from 'react'
import { Check } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import type { PelagoDelegationRecord } from '../../../../shared/ztc-bots/pelago-delegation-contract'
import type { PelagoMatterOwnerWaits } from '../../../../shared/ztc-bots/pelago-matter-contract'
import { PelagoDelegationReworkButton } from '../pelago-org/PelagoDelegationReworkButton'
import {
  canAcceptDelegation,
  canSendBackDelegation,
  type PelagoDelegationAction
} from '../pelago-org/use-pelago-delegation-actions'
import { resolveDecisionActionLabel } from '../ztc-dashboard/pelago-briefing-decisions-model'
import type { PelagoNeedsYouItem } from '../ztc-dashboard/pelago-needs-you-inbox-items'
import { pausedRunWords } from './pelago-matter-words'
import { ShowAllButton } from './PelagoMatterSections'

const SHOWN = 3

export function PelagoMatterOwnerWaitsBox({
  items,
  workflows,
  title,
  busyIds,
  onOpenItem,
  onOpenWorkflow,
  onTaskAction
}: {
  /** As Home lists them. */
  items: readonly PelagoNeedsYouItem[]
  workflows: PelagoMatterOwnerWaits['workflows']
  /** Of the matter, which a line need not repeat. */
  title: string
  busyIds: ReadonlySet<string>
  onOpenItem: (item: PelagoNeedsYouItem) => void
  onOpenWorkflow: (runId: string) => void
  onTaskAction: (task: PelagoDelegationRecord, action: PelagoDelegationAction, feedback?: string) => Promise<boolean>
}): React.JSX.Element | null {
  const t = useTranslate()
  const [isOpen, setIsOpen] = useState(false)
  const count = items.length + workflows.length
  if (count === 0) {
    return null
  }
  const shown = isOpen ? items : items.slice(0, SHOWN)
  return (
    <section
      aria-label={t('pelago.matter.ownerWaits', 'Needs your action ({{count}})', { count })}
      data-pelago-matter-owner-waits={count}
      className="flex min-w-0 shrink-0 flex-col gap-3 rounded-lg border border-status-warning-border bg-status-warning-background px-3.5 py-3"
    >
      {workflows.map((run) => (
        <div key={run.runId} className="flex min-w-0 flex-wrap items-center justify-between gap-2">
          <p className="min-w-0 flex-1 truncate text-[13px] font-medium text-foreground" title={run.title}>
            {pausedRunWords(run.reason, t)}
          </p>
          <Button type="button" size="xs" variant="secondary" onClick={() => onOpenWorkflow(run.runId)}>
            {t('pelago.matter.openWorkflow', 'Open workflow')}
          </Button>
        </div>
      ))}
      {shown.map((item) => {
        const task = item.kind === 'delegation' ? item.delegation : null
        const isBusy = task !== null && busyIds.has(task.delegationId)
        const isOwnTitle = item.title === title
        return (
          <div
            key={item.id}
            data-pelago-matter-owner-wait={item.id}
            className={
              task
                ? 'flex min-w-0 flex-col gap-2'
                : 'flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-2'
            }
          >
            <div className={task ? 'min-w-0' : 'min-w-0 flex-1 basis-52'}>
              {isOwnTitle ? null : (
                <p className="line-clamp-2 text-[13px] font-medium break-words text-foreground" title={item.title}>
                  {item.title}
                </p>
              )}
              <p
                className={
                  isOwnTitle
                    ? 'line-clamp-3 text-[13px] break-words text-foreground'
                    : 'line-clamp-2 text-xs break-words text-muted-foreground'
                }
              >
                {item.subtitle}
              </p>
            </div>
            <div className="flex min-w-0 flex-wrap items-center gap-1.5">
              {task && canAcceptDelegation(task) ? (
                <Button type="button" size="xs" disabled={isBusy} onClick={() => void onTaskAction(task, 'accept')}>
                  <Check className="size-3" aria-hidden />
                  <span>{t('ztc.org.delegation.accept', 'Accept')}</span>
                </Button>
              ) : null}
              {task && canSendBackDelegation(task) ? (
                <PelagoDelegationReworkButton
                  item={task}
                  busy={isBusy}
                  onSend={(feedback) => onTaskAction(task, 'reject', feedback)}
                />
              ) : null}
              <Button
                type="button"
                size="xs"
                variant={task ? 'secondary' : 'default'}
                onClick={() => onOpenItem(item)}
              >
                {resolveDecisionActionLabel(item, t)}
              </Button>
            </div>
          </div>
        )
      })}
      {items.length > SHOWN ? (
        <ShowAllButton isOpen={isOpen} count={items.length} onToggle={() => setIsOpen(!isOpen)} />
      ) : null}
    </section>
  )
}

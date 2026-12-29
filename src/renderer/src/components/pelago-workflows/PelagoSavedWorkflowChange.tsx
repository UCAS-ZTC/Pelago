// The ways to change a workflow in use: tell an employee, or set every step in the form.
import { useRef, useState } from 'react'
import { MessageSquare, Pencil } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { runWithFinally } from '@/lib/run-with-finally'
import type { Bot } from '../../../../shared/bot-types'
import type { PelagoPipelineDefinition } from '../../../../shared/ztc-bots/pelago-pipeline-contract'
import { PelagoWorkflowChangeBox } from './PelagoWorkflowChangeBox'
import {
  changeWorkflowMessage,
  tellEmployee,
  workflowContact
} from './pelago-workflow-employee-message'

export function PelagoSavedWorkflowChange({
  pipeline,
  bots,
  disabled,
  onEdit
}: {
  pipeline: PelagoPipelineDefinition
  bots: readonly Bot[]
  disabled: boolean
  onEdit: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const [open, setOpen] = useState(false)
  const [sending, setSending] = useState(false)
  const row = useRef<HTMLDivElement>(null)
  const contact = workflowContact(bots, pipeline.ownerBotId)
  const send = async (words: string): Promise<boolean> => {
    if (!contact) {
      return false
    }
    setSending(true)
    return runWithFinally(
      () =>
        tellEmployee(
          contact,
          changeWorkflowMessage({ name: pipeline.name, words, active: true }, t),
          t
        ),
      () => setSending(false)
    )
  }
  if (open && contact) {
    return (
      <PelagoWorkflowChangeBox
        employeeName={contact.name}
        busy={sending}
        onSend={send}
        onClose={() => {
          setOpen(false)
          requestAnimationFrame(() => row.current?.querySelector('button')?.focus())
        }}
      />
    )
  }
  return (
    <div ref={row} className="flex min-w-0 flex-wrap items-center gap-1.5">
      <Button
        type="button"
        size="xs"
        variant="secondary"
        disabled={disabled || !contact}
        title={
          contact
            ? undefined
            : t('pelago.workflows.change.nobody', 'Nobody is at work who could take this.')
        }
        onClick={() => setOpen(true)}
      >
        <MessageSquare aria-hidden />
        {t('pelago.workflows.change.tell', 'Tell an employee what to change')}
      </Button>
      <Button type="button" size="xs" variant="ghost" disabled={disabled} onClick={onEdit}>
        <Pencil aria-hidden />
        {t('pelago.workflows.change.editMyself', 'Edit it myself')}
      </Button>
    </div>
  )
}

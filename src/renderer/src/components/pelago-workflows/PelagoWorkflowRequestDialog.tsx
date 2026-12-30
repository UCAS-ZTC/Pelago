// "New workflow": one question in plain words. An employee turns the answer into a plan and shows it.
import { useId, useRef, useState } from 'react'
import { KeyRound, Loader2, Send, UserPlus } from 'lucide-react'
import { useBotsWaitingForModel } from '@/components/bots/use-bots-waiting-for-model'
import type { PelagoPipelinesRpcTarget } from '@/components/pelago-pipelines/pelago-pipelines-client'
import { openPelagoModelConnectDialog } from '@/components/settings/navigation/open-model-connect-dialog'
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
import { Textarea } from '@/components/ui/textarea'
import { useTranslate } from '@/i18n/use-translate'
import { runWithFinally } from '@/lib/run-with-finally'
import { useAppStore } from '@/store/index'
import type { Bot } from '../../../../shared/bot-types'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import { PelagoWorkflowOwnToolChips, useOwnToolsOf } from './PelagoWorkflowOwnToolChips'
import { askForWorkflow, workflowContact } from './pelago-workflow-employee-message'
import {
  keepWorkflowRequest,
  readWorkflowRequest,
  workflowExamples
} from './pelago-workflow-request'
import { useWorkflowHostFacts } from './use-workflow-host-facts'

function Obstacle({
  icon: Icon,
  text,
  action,
  onAction
}: {
  icon: typeof KeyRound
  text: string
  action: string
  onAction: () => void
}): React.JSX.Element {
  return (
    <div
      role="status"
      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-status-warning-border bg-status-warning-background px-3 py-2 text-xs text-foreground"
    >
      <span className="flex min-w-0 flex-1 basis-56 items-start gap-1.5">
        <Icon className="mt-0.5 size-3.5 shrink-0 text-status-warning-text" aria-hidden />
        <span className="min-w-0">{text}</span>
      </span>
      <Button type="button" size="sm" variant="outline" onClick={onAction}>
        {action}
      </Button>
    </div>
  )
}

export function PelagoWorkflowRequestDialog({
  hostId,
  target,
  bots,
  offline,
  onUseTemplate,
  onFillIn,
  onClose
}: {
  hostId: ExecutionHostId
  target: PelagoPipelinesRpcTarget
  bots: readonly Bot[]
  offline: boolean
  onUseTemplate: () => void
  /** Today's form, for those who want to set every step themselves. */
  onFillIn: () => void
  onClose: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const openModal = useAppStore((state) => state.openModal)
  const openDashboard = useAppStore((state) => state.openZtcDashboardPage)
  const [words, setWords] = useState(() => readWorkflowRequest(hostId))
  /** What the reader had written before an example took its place. */
  const [replaced, setReplaced] = useState<string | null>(null)
  const [chosenId, setChosenId] = useState<string | null>(null)
  const [sending, setSending] = useState(false)
  const box = useRef<HTMLTextAreaElement>(null)
  const helpId = useId()
  const examples = workflowExamples(t)
  const active = bots.filter((bot) => !bot.paused)
  const chosen = active.find((bot) => bot.id === chosenId) ?? workflowContact(bots, null)
  const waitsForModel = useBotsWaitingForModel(chosen ? [chosen] : [], hostId) > 0
  const hostFacts = useWorkflowHostFacts(target, !offline)
  const ownTools = useOwnToolsOf(offline ? null : chosen, hostFacts?.skills ?? null)
  const canSend = Boolean(words.trim()) && chosen !== null && !waitsForModel && !offline && !sending

  const write = (next: string): void => {
    setWords(next)
    keepWorkflowRequest(hostId, next)
  }
  const nameTool = (name: string): void => {
    const field = box.current
    const from = field?.selectionStart ?? words.length
    const to = field?.selectionEnd ?? from
    const quoted = t('pelago.workflows.request.toolName', '“{{name}}”', { name })
    write(`${words.slice(0, from)}${quoted}${words.slice(to)}`)
    // The caret goes behind the name once the box shows it.
    requestAnimationFrame(() => {
      field?.focus()
      field?.setSelectionRange(from + quoted.length, from + quoted.length)
    })
  }
  const startFrom = (example: string): void => {
    const own = words.trim() && !examples.some((entry) => entry.words === words)
    setReplaced(own ? words : replaced)
    write(example)
    box.current?.focus()
  }
  const send = async (): Promise<void> => {
    if (!canSend || !chosen) {
      return
    }
    setSending(true)
    await runWithFinally(
      async () => {
        if (await askForWorkflow(chosen, words, t)) {
          keepWorkflowRequest(hostId, '')
          onClose()
        }
      },
      () => setSending(false)
    )
  }

  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent
        size="list"
        showCloseButton
        busy={sending}
        data-workflow-request=""
        className="sm:max-w-xl"
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          box.current?.focus()
        }}
      >
        <DialogHeader>
          <DialogTitle>
            {t(
              'pelago.workflows.request.question',
              'What should an employee do for you regularly?'
            )}
          </DialogTitle>
          <DialogDescription id={helpId}>
            {t(
              'pelago.workflows.request.help',
              'Say what to do, with which programs or websites, how, what to mind and how often. Leave out what you are not sure of; the employee will ask you.'
            )}
          </DialogDescription>
        </DialogHeader>

        <Textarea
          ref={box}
          rows={7}
          value={words}
          disabled={sending}
          aria-label={t(
            'pelago.workflows.request.question',
            'What should an employee do for you regularly?'
          )}
          aria-describedby={helpId}
          onChange={(event) => write(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
              event.preventDefault()
              void send()
            }
          }}
        />

        {ownTools ? (
          <PelagoWorkflowOwnToolChips
            tools={ownTools}
            disabled={sending}
            onPick={nameTool}
            onAddTools={() => {
              onClose()
              openDashboard('integrations', { integrationsTab: 'mcp' })
            }}
          />
        ) : null}

        <div className="flex min-w-0 flex-col gap-1.5">
          <p className="text-xs text-muted-foreground">
            {t('pelago.workflows.request.examples', 'Or start from an example and change it:')}
          </p>
          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            {examples.map((example) => (
              <Button
                key={example.id}
                type="button"
                size="pill"
                variant="outline"
                disabled={sending}
                aria-pressed={words === example.words}
                title={example.words}
                onClick={() => startFrom(example.words)}
              >
                {example.label}
              </Button>
            ))}
            {replaced === null ? null : (
              <Button
                type="button"
                size="pill"
                variant="ghost"
                disabled={sending}
                onClick={() => {
                  write(replaced)
                  setReplaced(null)
                  box.current?.focus()
                }}
              >
                {t('pelago.workflows.request.ownWords', 'Back to my own words')}
              </Button>
            )}
          </div>
        </div>

        {chosen ? (
          <div className="flex min-w-0 flex-wrap items-center gap-2 text-xs text-foreground">
            <span>{t('pelago.workflows.request.who', 'Who takes it')}</span>
            <Select value={chosen.id} onValueChange={setChosenId} disabled={sending}>
              <SelectTrigger
                size="sm"
                density="compact"
                className="min-w-40 max-w-full"
                aria-label={t('pelago.workflows.request.who', 'Who takes it')}
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {active.map((bot) => (
                  <SelectItem key={bot.id} value={bot.id}>
                    {bot.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        ) : (
          <Obstacle
            icon={UserPlus}
            text={
              bots.length === 0
                ? t(
                    'pelago.workflows.request.nobody',
                    'Nobody works for you yet. Choose an employee first; what you wrote stays here.'
                  )
                : t(
                    'pelago.workflows.request.allPaused',
                    'All your employees are paused. Resume one of them, or choose a new one.'
                  )
            }
            action={t('ztc.home.askChief.browseTemplates', 'Browse employee templates')}
            onAction={() => {
              onClose()
              openModal('bot-templates')
            }}
          />
        )}
        {waitsForModel ? (
          <Obstacle
            icon={KeyRound}
            text={t(
              'pelago.workflows.request.noModel',
              'No AI model is connected yet, so {{name}} cannot answer. What you wrote stays here.',
              { name: chosen?.name ?? '' }
            )}
            action={t('pelago.connectModel.action', 'Connect a model')}
            onAction={() => openPelagoModelConnectDialog(target)}
          />
        ) : null}
        {offline ? (
          <p role="status" className="text-xs text-muted-foreground">
            {t(
              'pelago.workflows.request.offline',
              'This computer is not connected right now. What you wrote stays here until it is back.'
            )}
          </p>
        ) : null}

        <DialogFooter
          start={
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
              <Button type="button" size="inlineText" variant="link-muted" onClick={onUseTemplate}>
                {t('pelago.workflows.request.useTemplate', 'Start from a ready-made template')}
              </Button>
              <Button type="button" size="inlineText" variant="link-muted" onClick={onFillIn}>
                {t('pelago.workflows.request.fillIn', 'Fill it in myself')}
              </Button>
            </div>
          }
        >
          <Button type="button" size="sm" disabled={!canSend} onClick={() => void send()}>
            {sending ? (
              <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden />
            ) : (
              <Send className="size-3.5" aria-hidden />
            )}
            <span>
              {chosen
                ? t('pelago.workflows.sendTo', 'Send to {{name}}', { name: chosen.name })
                : t('pelago.workflows.request.send', 'Send')}
            </span>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

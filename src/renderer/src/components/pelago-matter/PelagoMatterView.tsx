// The page of one matter as the owner sees it; what its buttons do is given to it.
import { useId, useRef, useState } from 'react'
import { MessageSquare, MessageSquarePlus, RotateCcw, Square, Workflow } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import type { PelagoDelegationRecord } from '../../../../shared/ztc-bots/pelago-delegation-contract'
import type {
  PelagoMatterDetails,
  PelagoMatterInstructResult,
  PelagoMatterPart,
  PelagoMatterState
} from '../../../../shared/ztc-bots/pelago-matter-contract'
import { withoutRecordIds } from '../../../../shared/ztc-bots/pelago-record-ids'
import type { ZtcEvidenceRef } from '../../../../shared/ztc-bots/pelago-verified-artifact-contract'
import { BotItemClampedText } from '../bots/items/BotItemClampedText'
import { useIsCut } from '../bots/items/use-is-cut'
import { PelagoClaimsMarkNote } from '../pelago-org/PelagoClaimsMarkNote'
import { formatLocalizedDelegationNote } from '../pelago-org/pelago-delegation-localized-messages'
import { quotedFactsWords } from '../pelago-pipelines/pelago-quoted-facts-words'
import type { PelagoDelegationAction } from '../pelago-org/use-pelago-delegation-actions'
import type { PelagoNeedsYouItem } from '../ztc-dashboard/pelago-needs-you-inbox-items'
import { PelagoMatterInstructions } from './PelagoMatterInstructions'
import { PelagoMatterOwnerWaitsBox } from './PelagoMatterOwnerWaits'
import {
  MatterSection,
  PelagoMatterFiles,
  PelagoMatterParts,
  PelagoMatterProgress,
  PelagoMatterWaits
} from './PelagoMatterSections'
import { matterMetaWords, matterStateWords, unreadWords } from './pelago-matter-words'

const STATE_LOOK: Record<PelagoMatterState, React.ComponentProps<typeof Badge>['variant']> = {
  needs_owner: 'warning',
  to_resume: 'warning',
  stuck: 'destructive',
  waiting: 'secondary',
  running: 'secondary',
  failed: 'destructive',
  stopped: 'outline',
  done: 'success'
}

export type PelagoMatterViewActions = {
  onOpenItem: (item: PelagoNeedsYouItem) => void
  onTaskAction: (task: PelagoDelegationRecord, action: PelagoDelegationAction, feedback?: string) => Promise<boolean>
  onOpenPart: (part: PelagoMatterPart) => void
  onOpenResult: () => void
  onOpenWorkflow: (runId: string) => void
  onOpenRun: () => void
  onOpenChat: () => void
  onInspect: (evidence: ZtcEvidenceRef, title: string) => void
  onInstruct: (text: string) => Promise<PelagoMatterInstructResult>
  /** True when the answer reached who asked. */
  onAnswer: (questionId: string, text: string) => Promise<boolean>
  /** Has everything of it resumed that the end of the app cut off. */
  onResume: () => void
  onStop: () => void
  onRetry: () => void
}

/** Name and state; the dialog around it gives the heading its role. */
export function PelagoMatterHead({
  matter,
  now,
  Title
}: {
  matter: PelagoMatterDetails
  now: number
  Title: React.ElementType
}): React.JSX.Element {
  const t = useTranslate()
  const title = matter.title || t('pelago.matter.untitled', 'Matter without a name')
  return (
    <header className="flex shrink-0 flex-col gap-1.5 pr-7 text-left">
      <span className="text-xs text-muted-foreground">{t('pelago.matter.heading', 'Matter details')}</span>
      <Title className="line-clamp-2 text-lg leading-snug font-semibold break-words text-foreground" title={title}>
        {title}
      </Title>
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
        <Badge variant={STATE_LOOK[matter.state]} data-pelago-matter-state={matter.state}>
          {matterStateWords(matter.state, t)}
        </Badge>
        {matter.othersRunning > 0 ? (
          <span data-pelago-matter-others={matter.othersRunning} className="text-foreground">
            {t('pelago.matter.othersRunning', '{{count}} more in progress', { count: matter.othersRunning })}
          </span>
        ) : null}
        <span className="min-w-0 break-words">{matterMetaWords(matter, now, t)}</span>
      </div>
    </header>
  )
}

function Order({ text }: { text: string }): React.JSX.Element {
  const t = useTranslate()
  const [isOpen, setIsOpen] = useState(false)
  const body = useRef<HTMLParagraphElement>(null)
  const isCut = useIsCut(body, text, isOpen)
  return (
    <MatterSection title={t('pelago.matter.order', 'Order')}>
      <p
        ref={body}
        data-pelago-matter-order=""
        className={`text-[13px] leading-relaxed break-words whitespace-pre-wrap text-foreground/90 ${isOpen ? '' : 'line-clamp-2'}`}
      >
        {text}
      </p>
      {isCut || isOpen ? (
        <button
          type="button"
          aria-expanded={isOpen}
          onClick={() => setIsOpen(!isOpen)}
          className="w-fit cursor-pointer rounded-sm text-xs text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
        >
          {isOpen ? t('pelago.matter.less', 'Show less') : t('pelago.matter.more', 'Show all')}
        </button>
      ) : null}
    </MatterSection>
  )
}

export function PelagoMatterView({
  matter,
  items,
  now,
  error,
  busyIds,
  isStopping,
  canOpenLocalFile,
  actions
}: {
  matter: PelagoMatterDetails
  /** What waits for the owner, as Home lists it. */
  items: readonly PelagoNeedsYouItem[]
  now: number
  /** The last read failed; what is shown is the one before. */
  error: string | null
  busyIds: ReadonlySet<string>
  isStopping: boolean
  canOpenLocalFile: boolean
  actions: PelagoMatterViewActions
}): React.JSX.Element {
  const t = useTranslate()
  const regionId = useId()
  const [isInstructing, setIsInstructing] = useState(false)
  const { task, result, holder } = matter
  const asked = matter.asked?.trim() ?? ''
  const isResultAbove = items.some((item) => item.kind === 'delegation' && item.delegation.delegationId === task?.delegationId)
  const summary = result
    ? quotedFactsWords(withoutRecordIds(formatLocalizedDelegationNote(t, result.summary)), t)
    : ''
  const questions = items.flatMap((item) => (item.kind === 'delegation-question' ? [item.question] : []))
  const canStop = matter.stops.tasks.length + matter.stops.workflows.length > 0
  const [only] = matter.parts.length === 1 ? matter.parts : []
  return (
    <>
      <div
        id={regionId}
        tabIndex={0}
        role="region"
        aria-label={t('pelago.matter.heading', 'Matter details')}
        className="scrollbar-sleek flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto rounded-md pr-1 outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
      >
        {error || matter.unread.length > 0 ? (
          <div
            role="status"
            data-pelago-matter-unread={matter.unread.join(' ')}
            className="flex min-w-0 shrink-0 items-center justify-between gap-2 rounded-lg border border-destructive/30 bg-destructive/[0.06] px-3 py-1.5 text-xs text-destructive"
          >
            <span className="min-w-0 break-words">
              {error ? t('pelago.matter.loadFailed', 'This matter could not be read.') : unreadWords(matter.unread, t)}
            </span>
            <Button type="button" size="xs" variant="outline" onClick={actions.onRetry}>
              {t('ztc.commandCenter.retry', 'Retry')}
            </Button>
          </div>
        ) : null}

        <PelagoMatterOwnerWaitsBox
          items={items}
          workflows={matter.ownerWaits.workflows}
          title={matter.title}
          busyIds={busyIds}
          onOpenItem={actions.onOpenItem}
          onOpenWorkflow={actions.onOpenWorkflow}
          onTaskAction={actions.onTaskAction}
        />

        {only ? <PelagoClaimsMarkNote mark={only.claimsMark} /> : null}

        {asked && asked !== matter.title ? <Order text={asked} /> : null}

        {summary && !isResultAbove ? (
          <MatterSection
            title={
              result?.isCorrected
                ? t('pelago.matter.resultCorrected', 'Corrected result')
                : t('pelago.matter.result', 'Result')
            }
          >
            <div data-pelago-matter-result="" className="min-w-0 break-words">
              <BotItemClampedText text={summary} clampClassName="max-h-24 [mask-image:linear-gradient(black_84px,transparent_96px)]" />
            </div>
            {task ? (
              <Button type="button" size="xs" variant="secondary" className="w-fit" onClick={actions.onOpenResult}>
                {t('pelago.briefing.decisions.action.reviewResult', 'Review result')}
              </Button>
            ) : null}
          </MatterSection>
        ) : null}

        <PelagoMatterWaits waits={matter.waits} />
        <PelagoMatterParts parts={matter.parts} onOpenPart={actions.onOpenPart} />
        <PelagoMatterProgress matter={matter} now={now} />
        <PelagoMatterFiles files={matter.files} canOpenLocalFile={canOpenLocalFile} onInspect={actions.onInspect} />
      </div>

      {isInstructing && holder ? (
        <PelagoMatterInstructions
          matterKey={`${matter.ref.id}:${matter.ref.messageId ?? ''}`}
          name={holder.name}
          isLocal={canOpenLocalFile}
          question={questions.length === 1 ? questions[0]! : null}
          onSend={actions.onInstruct}
          onAnswer={actions.onAnswer}
          onClose={() => setIsInstructing(false)}
        />
      ) : (
        <footer className="flex min-w-0 shrink-0 flex-wrap items-center gap-2" data-pelago-matter-actions="">
          {matter.resumes?.length ? (
            <Button type="button" size="toolbar" data-pelago-resume={matter.resumes.length} onClick={actions.onResume}>
              <RotateCcw className="size-3.5" aria-hidden />
              <span>{t('pelago.resume.action', 'Resume')}</span>
            </Button>
          ) : null}
          {matter.canInstruct && holder ? (
            <Button type="button" size="toolbar" variant="secondary" onClick={() => setIsInstructing(true)}>
              <MessageSquarePlus className="size-3.5" aria-hidden />
              <span>{t('pelago.matter.instruct.action', 'Add instructions')}</span>
            </Button>
          ) : null}
          {holder?.sessionId ? (
            <Button type="button" size="toolbar" variant="secondary" onClick={actions.onOpenChat}>
              <MessageSquare className="size-3.5" aria-hidden />
              <span>{t('pelago.briefing.decisions.openChat', 'Open chat')}</span>
            </Button>
          ) : null}
          {matter.kind === 'workflow' ? (
            <Button type="button" size="toolbar" variant="secondary" onClick={() => actions.onOpenWorkflow(matter.ref.id)}>
              <Workflow className="size-3.5" aria-hidden />
              <span>{t('pelago.matter.openWorkflow', 'Open workflow')}</span>
            </Button>
          ) : null}
          {matter.scheduleId ? (
            <Button type="button" size="toolbar" variant="secondary" onClick={actions.onOpenRun}>
              {t('pelago.matter.openRun', 'Open run')}
            </Button>
          ) : null}
          {canStop ? (
            <Button type="button" size="toolbar" variant="secondary" disabled={isStopping} onClick={actions.onStop}>
              <Square className="size-3.5" aria-hidden />
              <span>{t('ztc.org.delegation.cancel', 'Stop this matter')}</span>
            </Button>
          ) : null}
        </footer>
      )}
    </>
  )
}

// A workflow an employee proposes, in the chat it was asked for in: the whole plan and the owner's answers. Once
// it is answered or a newer plan took its place, the card is one quiet line.
import { useContext } from 'react'
import { RefreshCw, Workflow } from 'lucide-react'
import { PelagoWorkflowConfirmedRow } from '@/components/pelago-workflows/PelagoWorkflowConfirmedRow'
import { PelagoWorkflowDraftBody } from '@/components/pelago-workflows/PelagoWorkflowDraftBody'
import { useWorkflowDraft } from '@/components/pelago-workflows/use-workflow-draft'
import {
  useAnsweredWorkflowRecord,
  type WorkflowDraftOutcome
} from '@/components/pelago-workflows/use-workflow-draft-card'
import { Button } from '@/components/ui/button'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { useBots } from '@/lib/bot-catalog'
import { ownBotHost } from '@/lib/bot-hosts'
import { getRuntimeTargetHostId } from '@/runtime/rpc/targets/runtime-client-target'
import type { PelagoWorkflowDraftNotice } from '../../../../shared/ztc-bots/pelago-workflow-plan'
import {
  NativeChatCardAvatar,
  NativeChatCardFrame,
  NativeChatCardStatus
} from './NativeChatCardFrame'
import { useNativeChatVisualOwner } from './media/visuals/native-chat-visual-owner'
import { NativeChatEventRow } from './messages/events/NativeChatEventRow'
import { NativeChatBotKickoffContext } from './native-chat-bot-kickoff-view'

function answeredWords(outcome: WorkflowDraftOutcome | null, name: string, t: Translate): string {
  switch (outcome) {
    case 'enabled':
      return t('pelago.workflows.row.enabled', 'You switched on “{{name}}”', { name })
    case 'saved':
      return t('pelago.workflows.row.saved', 'You saved “{{name}}”', { name })
    case 'discarded':
      return t('pelago.workflows.row.discarded', 'You dropped the plan “{{name}}”', { name })
    case null:
      return t('pelago.workflows.row.answered', 'The plan “{{name}}” was already answered', {
        name
      })
  }
}

function QuietLine({
  timestamp,
  children
}: {
  timestamp: number | null
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <NativeChatEventRow icon={<Workflow aria-hidden className="size-3.5" />} timestamp={timestamp}>
      {children}
    </NativeChatEventRow>
  )
}

export function NativeChatWorkflowDraftCard({
  notice,
  timestamp
}: {
  notice: PelagoWorkflowDraftNotice
  timestamp: number | null
}): React.JSX.Element {
  const t = useTranslate()
  const owner = useNativeChatVisualOwner()
  const chat = useContext(NativeChatBotKickoffContext)
  const target = owner?.target ?? ownBotHost().target
  const hostId = getRuntimeTargetHostId(target)
  const bots = useBots().filter((bot) => bot.hostId === hostId)
  const { pipelineId, revision, name } = notice
  const { reading, refresh } = useWorkflowDraft({ hostId, target, pipelineId })
  const answered = useAnsweredWorkflowRecord(hostId, pipelineId, revision)

  if (reading.status === 'unsupported') {
    return (
      <QuietLine timestamp={timestamp}>
        {t(
          'pelago.workflows.row.unsupported',
          'A plan for “{{name}}”. This computer runs an older version, so answer the employee here in the chat.',
          { name }
        )}
      </QuietLine>
    )
  }
  if (reading.status === 'ready' && reading.draft?.revision !== revision) {
    const confirmedHere =
      !(reading.draft && reading.draft.revision > revision) &&
      answered &&
      (answered.outcome === 'enabled' || answered.outcome === 'saved')
    return (
      <QuietLine timestamp={timestamp}>
        {reading.draft && reading.draft.revision > revision ? (
          t(
            'pelago.workflows.row.replaced',
            'An earlier plan of “{{name}}”; a newer one took its place',
            {
              name
            }
          )
        ) : confirmedHere ? (
          <PelagoWorkflowConfirmedRow record={answered} target={target} onUndone={refresh} />
        ) : (
          answeredWords(answered?.outcome ?? null, name, t)
        )}
      </QuietLine>
    )
  }
  const draft = reading.status === 'ready' ? reading.draft : null
  return (
    <NativeChatCardFrame
      avatar={
        <NativeChatCardAvatar compact>
          <Workflow className="size-3.5 text-muted-foreground" aria-hidden />
        </NativeChatCardAvatar>
      }
      heading={
        draft?.replacesVersion == null
          ? t('pelago.workflows.isNew', 'New workflow')
          : t('pelago.workflows.isChange', 'Change to a workflow')
      }
      status={
        draft ? (
          <NativeChatCardStatus tone="warning">
            {t('pelago.workflows.waiting', 'Waiting for you')}
          </NativeChatCardStatus>
        ) : undefined
      }
      title={draft?.name ?? name}
    >
      {draft ? (
        <div className="mt-2">
          <PelagoWorkflowDraftBody
            key={draft.revision}
            draft={draft}
            hostId={hostId}
            target={target}
            bots={bots}
            confirmSource="chat_card"
            sendHere={chat ? chat.send : undefined}
            onAnswered={refresh}
            layout={({ plan, answers }) => (
              <>
                {plan}
                <div className="mt-3 border-t border-border pt-3">{answers}</div>
              </>
            )}
          />
        </div>
      ) : reading.status === 'error' ? (
        <div
          role="alert"
          className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground"
        >
          <span>
            {t(
              'pelago.workflows.row.unread',
              'The plan could not be read. The computer it is on may be offline.'
            )}
          </span>
          <Button type="button" size="xs" variant="outline" onClick={refresh}>
            <RefreshCw className="size-3" aria-hidden />
            {t('pelago.common.retry', 'Retry')}
          </Button>
        </div>
      ) : (
        <p role="status" className="mt-1 text-xs text-muted-foreground">
          {t('pelago.workflows.row.loading', 'Reading the plan…')}
        </p>
      )}
    </NativeChatCardFrame>
  )
}

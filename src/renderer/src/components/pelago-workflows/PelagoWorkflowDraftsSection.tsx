// "Waiting for you" at the top of the workflow page: every proposed workflow with its plan and the answers.
import { useState } from 'react'
import { ChevronRight, RefreshCw } from 'lucide-react'
import type { PelagoPipelinesRpcTarget } from '@/components/pelago-pipelines/pelago-pipelines-client'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { Bot } from '../../../../shared/bot-types'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type { PelagoWorkflowDraft } from '../../../../shared/ztc-bots/pelago-workflow-plan'
import { PelagoWorkflowConfirmedRow } from './PelagoWorkflowConfirmedRow'
import { PelagoWorkflowDraftBody } from './PelagoWorkflowDraftBody'
import { refreshWorkflowDrafts, useWorkflowDrafts } from './pelago-workflow-drafts-store'
import { useRecentConfirmedWorkflows } from './use-workflow-draft-card'

type Place = {
  hostId: ExecutionHostId
  target: PelagoPipelinesRpcTarget
  bots: readonly Bot[]
  offline: boolean
}

function DraftArticle({
  draft,
  startOpen,
  place
}: {
  draft: PelagoWorkflowDraft
  startOpen: boolean
  place: Place
}): React.JSX.Element {
  const t = useTranslate()
  const [open, setOpen] = useState(startOpen)
  const maker = place.bots.find((bot) => bot.id === draft.createdByBotId)?.name
  return (
    <article
      data-workflow-draft={draft.pipelineId}
      aria-label={draft.name}
      className="pelago-surface-card flex min-w-0 flex-col gap-3 rounded-xl border border-primary/35 bg-card p-3.5 shadow-xs"
    >
      <h3 className="min-w-0">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
          className="flex w-full min-w-0 items-start gap-2 rounded-md text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <ChevronRight
            className={cn(
              'mt-0.5 size-4 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none',
              open && 'rotate-90'
            )}
            aria-hidden
          />
          <span className="min-w-0 flex-1">
            <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
              <span className="min-w-0 text-sm font-semibold text-foreground [overflow-wrap:anywhere]">
                {draft.name}
              </span>
              <Badge variant="warning">
                {draft.replacesVersion === null
                  ? t('pelago.workflows.isNew', 'New workflow')
                  : t('pelago.workflows.isChange', 'Change to a workflow')}
              </Badge>
            </span>
            {maker ? (
              <span className="mt-0.5 block text-2xs font-normal text-muted-foreground">
                {t('pelago.workflows.makerLine', 'Made by {{name}}', { name: maker })}
              </span>
            ) : null}
          </span>
        </button>
      </h3>
      {open ? (
        <PelagoWorkflowDraftBody
          key={draft.revision}
          draft={draft}
          hostId={place.hostId}
          target={place.target}
          bots={place.bots}
          confirmSource="automations_page"
          offline={place.offline}
          layout={({ plan, answers }) => (
            <>
              {plan}
              <div className="border-t border-border pt-3">{answers}</div>
            </>
          )}
        />
      ) : null}
    </article>
  )
}

export function PelagoWorkflowDraftsSection(place: Place): React.JSX.Element | null {
  const t = useTranslate()
  const { hostId, target, offline } = place
  const { status, drafts } = useWorkflowDrafts({ hostId, target, enabled: !offline })
  const [, setTick] = useState(0)
  const recentConfirmed = useRecentConfirmedWorkflows(hostId).filter(
    (entry) => !drafts.some((draft) => draft.pipelineId === entry.pipelineId)
  )
  const title = t('pelago.workflows.waiting', 'Waiting for you')
  if (status === 'error' && drafts.length === 0 && recentConfirmed.length === 0) {
    return (
      <div
        role="alert"
        className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-muted/30 px-3 py-2 text-xs text-muted-foreground"
      >
        <span>
          {t('pelago.workflows.unread', 'Workflows that wait for you could not be read.')}
        </span>
        <Button
          type="button"
          size="xs"
          variant="outline"
          onClick={() => void refreshWorkflowDrafts(hostId)}
        >
          <RefreshCw className="size-3" aria-hidden />
          {t('pelago.common.retry', 'Retry')}
        </Button>
      </div>
    )
  }
  if (drafts.length === 0 && recentConfirmed.length === 0) {
    return null
  }
  return (
    <section aria-label={title} data-workflow-drafts="" className="flex min-w-0 flex-col gap-2.5">
      {drafts.length > 0 ? (
        <h2 className="flex items-center gap-2 text-xs font-semibold text-foreground">
          {title}
          <Badge variant="default">
            <span className="tabular-nums">{drafts.length}</span>
          </Badge>
        </h2>
      ) : null}
      {recentConfirmed.map((entry) => (
        <div
          key={`${entry.pipelineId}:${entry.revision}`}
          role="status"
          className="rounded-xl border border-border bg-muted/30 px-3.5 py-2.5 text-xs text-foreground"
        >
          <PelagoWorkflowConfirmedRow
            record={entry}
            target={target}
            onExpired={() => setTick((n) => n + 1)}
          />
        </div>
      ))}
      {drafts.map((draft, index) => (
        <DraftArticle key={draft.pipelineId} draft={draft} startOpen={index === 0} place={place} />
      ))}
    </section>
  )
}

// The whole plan of a proposed workflow over the page the reader is on.
import type { PelagoPipelinesRpcTarget } from '@/components/pelago-pipelines/pelago-pipelines-client'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { useTranslate } from '@/i18n/use-translate'
import type { Bot } from '../../../../shared/bot-types'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type { PelagoWorkflowDraft } from '../../../../shared/ztc-bots/pelago-workflow-plan'
import { PelagoWorkflowDraftBody } from './PelagoWorkflowDraftBody'

export function PelagoWorkflowDraftDialog({
  draft,
  hostId,
  target,
  bots,
  onClose
}: {
  draft: PelagoWorkflowDraft
  hostId: ExecutionHostId
  target: PelagoPipelinesRpcTarget
  bots: readonly Bot[]
  onClose: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const maker = bots.find((bot) => bot.id === draft.createdByBotId)?.name
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent
        size="list"
        showCloseButton
        data-workflow-draft-dialog={draft.pipelineId}
        className="flex max-h-[calc(100dvh-3rem)] flex-col overflow-hidden sm:max-w-2xl"
      >
        <DialogHeader className="shrink-0">
          <DialogTitle>
            <span className="line-clamp-3">{draft.name}</span>
          </DialogTitle>
          <DialogDescription>
            {maker
              ? t('pelago.workflows.madeBy', 'A workflow {{name}} made for you. Please check it.', {
                  name: maker
                })
              : t('pelago.workflows.madeForYou', 'A workflow made for you. Please check it.')}
          </DialogDescription>
        </DialogHeader>
        <PelagoWorkflowDraftBody
          key={draft.revision}
          draft={draft}
          hostId={hostId}
          target={target}
          bots={bots}
          confirmSource="home_dialog"
          onAnswered={onClose}
          onLeave={onClose}
          layout={({ plan, answers }) => (
            <>
              <div
                tabIndex={0}
                role="region"
                aria-label={t('pelago.workflows.planRegion', 'The plan')}
                className="scrollbar-sleek flex min-h-0 flex-1 flex-col overflow-y-auto rounded-md outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
              >
                {plan}
              </div>
              <div className="shrink-0 border-t border-border pt-3">{answers}</div>
            </>
          )}
        />
      </DialogContent>
    </Dialog>
  )
}

// The plan of a workflow in use: short at first, whole on demand.
import { useId, useState } from 'react'
import { ChevronRight } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { Bot } from '../../../../shared/bot-types'
import type { PelagoPipelineDefinition } from '../../../../shared/ztc-bots/pelago-pipeline-contract'
import { PelagoWorkflowPlanView } from './PelagoWorkflowPlanView'
import { savedWorkflowPlan } from './pelago-workflow-plan-of-definition'

export function PelagoSavedWorkflowPlan({
  pipeline,
  bots
}: {
  pipeline: PelagoPipelineDefinition
  bots: readonly Bot[]
}): React.JSX.Element {
  const t = useTranslate()
  const [open, setOpen] = useState(false)
  const id = useId()
  const { plan, complete } = savedWorkflowPlan(pipeline, { bots, t })
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <div id={id} className="min-w-0">
        <PelagoWorkflowPlanView
          plan={plan}
          complete={complete || !open}
          bots={bots}
          brief={!open}
        />
      </div>
      <Button
        type="button"
        size="xs"
        variant="ghost-muted"
        className="self-start"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((value) => !value)}
      >
        <ChevronRight
          className={cn('transition-transform motion-reduce:transition-none', open && 'rotate-90')}
          aria-hidden
        />
        {open
          ? t('pelago.workflows.hidePlan', 'Show the short version')
          : t('pelago.workflows.showPlan', 'Show the whole plan')}
      </Button>
    </div>
  )
}

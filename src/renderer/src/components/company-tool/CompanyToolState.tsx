// The state of a tool as a sign and a word, with what is wrong and what helps where it does not work.
import {
  Circle,
  CircleAlert,
  CircleCheck,
  CircleHelp,
  CirclePause,
  Loader2,
  type LucideIcon
} from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { toolProblemWords, toolStateWords } from '@/lib/company-tool/company-tool-state-words'
import type {
  PelagoCompanyToolRow,
  PelagoCompanyToolState
} from '../../../../shared/ztc-bots/pelago-company-tool'

const SIGNS: Record<PelagoCompanyToolState, { icon: LucideIcon; className: string }> = {
  waiting_for_owner: { icon: CircleHelp, className: 'text-status-warning-text' },
  trying: { icon: Loader2, className: 'text-muted-foreground animate-spin motion-reduce:animate-none' },
  starting: { icon: Loader2, className: 'text-muted-foreground animate-spin motion-reduce:animate-none' },
  works: { icon: CircleCheck, className: 'text-status-success' },
  fails: { icon: CircleAlert, className: 'text-destructive' },
  not_tried: { icon: Circle, className: 'text-muted-foreground' },
  off: { icon: CirclePause, className: 'text-muted-foreground' }
}

export function CompanyToolState({
  tool
}: {
  tool: Pick<PelagoCompanyToolRow, 'state' | 'problem' | 'kind'>
}): React.JSX.Element {
  const t = useTranslate()
  const { icon: Icon, className } = SIGNS[tool.state]
  const problem =
    tool.state === 'fails' ? toolProblemWords(tool.problem ?? 'other', tool.kind, t) : null
  return (
    <div role="status" data-company-tool-state={tool.state} className="flex min-w-0 items-start gap-1.5">
      <Icon className={cn('mt-0.5 size-3.5 shrink-0', className)} aria-hidden />
      <div className="min-w-0">
        <p className="text-xs font-medium text-foreground">{toolStateWords(tool.state, t)}</p>
        {problem ? (
          <p className="break-words text-2xs text-muted-foreground">
            {problem.what} {problem.todo}
          </p>
        ) : null}
      </div>
    </div>
  )
}

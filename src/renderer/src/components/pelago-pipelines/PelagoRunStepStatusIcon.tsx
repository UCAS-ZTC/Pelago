// How far one step of a run has got, as a mark on the timeline.
import { AlertTriangle, CheckCircle2, Clock, Loader2, XCircle } from 'lucide-react'
import type { PelagoPipelineStepExecution } from '../../../../shared/ztc-bots/pelago-pipeline-contract'

export function PelagoRunStepStatusIcon({
  status
}: {
  status: PelagoPipelineStepExecution['status']
}): React.JSX.Element {
  if (status === 'completed') {
    return <CheckCircle2 className="size-4 shrink-0 text-[var(--status-success)]" aria-hidden />
  }
  if (status === 'working') {
    return (
      <Loader2
        className="size-4 shrink-0 animate-spin text-primary motion-reduce:animate-none"
        aria-hidden
      />
    )
  }
  if (status === 'input-required') {
    return (
      <AlertTriangle
        className="size-4 shrink-0 text-[var(--status-warning-foreground)]"
        aria-hidden
      />
    )
  }
  if (status === 'failed') {
    return <XCircle className="size-4 shrink-0 text-destructive" aria-hidden />
  }
  return <Clock className="size-4 shrink-0 text-muted-foreground" aria-hidden />
}

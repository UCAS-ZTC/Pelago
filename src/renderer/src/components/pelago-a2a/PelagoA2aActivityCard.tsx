// Recent Inbound Cross-Team A2A Requests audit list (filtered from SOP pipeline runs with triggerKind === 'a2a').
import { useMemo } from 'react'
import { Activity } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { getIntlLocale } from '@/i18n/i18n'
import { useTranslate } from '@/i18n/use-translate'
import type { PelagoA2aClientTokenMeta } from '../../../../shared/pelago-a2a/pelago-a2a-contract'
import type { PelagoPipelineRun } from '../../../../shared/ztc-bots/pelago-pipeline-contract'
import {
  formatPipelineDuration,
  pelagoTaskStateBadgeVariant,
  pelagoTaskStateLabel
} from '../pelago-pipelines/pelago-pipeline-status-styles'

export function PelagoA2aActivityCard({
  runs,
  tokens
}: {
  runs: readonly PelagoPipelineRun[]
  tokens: readonly PelagoA2aClientTokenMeta[]
}): React.JSX.Element {
  const t = useTranslate()
  const inboundRuns = useMemo(
    () => runs.filter((run) => run.triggerKind === 'a2a').slice(0, 12),
    [runs]
  )
  const tokenMap = useMemo(() => new Map(tokens.map((tok) => [tok.tokenId, tok])), [tokens])

  return (
    <section className="flex flex-col gap-2.5 rounded-xl border bg-card p-4 shadow-xs">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Activity className="size-4 text-primary" aria-hidden />
          <h3 className="text-sm font-semibold text-foreground">
            {t('pelago.a2a.inboundActivityTitle', 'Recent Inbound A2A Activity')}
          </h3>
        </div>
        <Badge variant="outline">
          <span className="font-mono tabular-nums">{inboundRuns.length}</span>
        </Badge>
      </div>
      {inboundRuns.length === 0 ? (
        <p className="py-3 text-center text-2xs text-muted-foreground">
          {t(
            'pelago.a2a.noInboundActivity',
            'No inbound A2A requests yet. When a partner team invokes an exposed skill, sandboxed execution logs appear here.'
          )}
        </p>
      ) : (
        <ul className="flex flex-col gap-1.5">
          {inboundRuns.map((run) => {
            const callerToken = run.cursor.a2aCallerTokenId
              ? tokenMap.get(run.cursor.a2aCallerTokenId)
              : undefined
            const callerLabel = callerToken
              ? `${callerToken.label} (${callerToken.tokenTail})`
              : run.cursor.a2aCallerTokenId
                ? `${run.cursor.a2aCallerTokenId.slice(0, 12)}…`
                : t('pelago.a2a.unknownCaller', 'External caller')
            return (
              <li
                key={run.runId}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/70 bg-background px-3 py-2 text-2xs"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="truncate font-medium text-foreground">{run.pipelineName}</span>
                    <Badge variant="outline">
                      <span>{callerLabel}</span>
                    </Badge>
                  </div>
                  <div className="mt-0.5 flex flex-wrap items-center gap-2 font-mono text-3xs text-muted-foreground tabular-nums">
                    <span>{run.runId.slice(0, 12)}</span>
                    <span>
                      {formatPipelineDuration(run.startedAt, run.settledAt, run.updatedAt)}
                    </span>
                    <span>${run.totalCostUsd.toFixed(4)}</span>
                    <span>
                      {new Intl.DateTimeFormat(getIntlLocale(), {
                        dateStyle: 'short',
                        timeStyle: 'short'
                      }).format(new Date(run.createdAt))}
                    </span>
                  </div>
                </div>
                <Badge variant={pelagoTaskStateBadgeVariant(run.status)}>
                  <span>{pelagoTaskStateLabel(t, run.status, run.pausedReason)}</span>
                </Badge>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}

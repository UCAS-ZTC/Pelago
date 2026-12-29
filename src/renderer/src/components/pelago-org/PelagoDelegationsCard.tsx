// Live zero-token event-driven delegation feed showing auto-harvested reports, fail-fast crashes, stalls, rework, and batch status.
import { useState } from 'react'
import { Activity, Loader2 } from 'lucide-react'
import { PelagoEvidenceDrawer } from '@/components/pelago-evidence/PelagoEvidenceDrawer'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { useTranslate } from '@/i18n/use-translate'
import type { PelagoDelegationRecord } from '../../../../shared/ztc-bots/pelago-delegation-contract'
import type { ZtcEvidenceRef } from '../../../../shared/ztc-bots/pelago-verified-artifact-contract'
import { PelagoDelegationRow } from './PelagoDelegationRow'
import { openDelegationAssigneeSession } from './pelago-delegation-session-open'
import type { PelagoOrgRpcTarget } from './pelago-org-client'
import { usePelagoDelegationActions } from './use-pelago-delegation-actions'

export function PelagoDelegationsCard({
  target,
  delegations,
  botNameById,
  onChanged
}: {
  target: PelagoOrgRpcTarget
  delegations: readonly PelagoDelegationRecord[]
  botNameById: ReadonlyMap<string, string>
  onChanged: () => Promise<void>
}): React.JSX.Element {
  const t = useTranslate()
  const { busyIds, act } = usePelagoDelegationActions(target, onChanged)
  const [expandedId, setExpandedId] = useState<string | null>(null)
  const [selectedEvidence, setSelectedEvidence] = useState<{
    evidence: ZtcEvidenceRef
    title: string
  } | null>(null)

  const handleOpenSession = (item: PelagoDelegationRecord, assigneeName: string) =>
    openDelegationAssigneeSession({ delegation: item, assigneeName, target, t })

  return (
    <Card size="sm" className="min-w-0 overflow-hidden">
      <CardHeader>
        <div className="flex min-w-0 items-start justify-between gap-2">
          <div className="flex min-w-0 flex-1 items-start gap-2">
            <Activity className="mt-0.5 size-4 shrink-0 text-ztc-chart-2" aria-hidden />
            <div className="min-w-0 flex-1">
              <CardTitle className="break-words">
                {t('ztc.org.delegation.title', 'Delegated tasks')}
              </CardTitle>
              <CardDescription className="break-words">
                {t(
                  'ztc.org.delegation.desc',
                  'See how far each delegated task has got. If an employee stops without reporting, Pelago collects the result. If a task fails, the direct manager is told right away.'
                )}
              </CardDescription>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {busyIds.size > 0 ? (
              <Loader2
                className="size-3.5 animate-spin text-muted-foreground motion-reduce:animate-none"
                aria-hidden
              />
            ) : null}
            <Badge variant="secondary" className="shrink-0">
              {delegations.length}
            </Badge>
          </div>
        </div>
      </CardHeader>
      <CardContent className="min-w-0 overflow-hidden">
        <div className="scrollbar-sleek flex max-h-96 min-w-0 flex-col gap-2 overflow-x-hidden overflow-y-auto">
          {delegations.length === 0 ? (
            <p className="py-3 text-center text-xs text-muted-foreground">
              {t(
                'ztc.org.delegation.empty',
                'No delegated tasks yet. Click “Dispatch” on an employee above or let your Chief of Staff hand out work. Progress appears here.'
              )}
            </p>
          ) : (
            delegations.map((item) => {
              const issuerName = item.issuerBotId
                ? (botNameById.get(item.issuerBotId) ?? item.issuerBotId)
                : t('ztc.org.ownerLabel', 'Owner')
              const assigneeName = botNameById.get(item.assigneeBotId) ?? item.assigneeBotId
              const expanded = expandedId === item.delegationId
              return (
                <PelagoDelegationRow
                  key={item.delegationId}
                  item={item}
                  issuerName={issuerName}
                  assigneeName={assigneeName}
                  canOpenLocalFile={target.kind === 'local'}
                  busy={busyIds.has(item.delegationId)}
                  expanded={expanded}
                  onToggleExpand={() => setExpandedId(expanded ? null : item.delegationId)}
                  onOpenSession={() => void handleOpenSession(item, assigneeName)}
                  onAction={(action, feedback) => act(item, action, feedback)}
                  onInspectArtifact={(evidence) =>
                    setSelectedEvidence({ evidence, title: item.title })
                  }
                  onCodeAccepted={() => void onChanged()}
                />
              )
            })
          )}
        </div>
      </CardContent>
      <PelagoEvidenceDrawer
        evidence={selectedEvidence?.evidence ?? null}
        title={selectedEvidence?.title}
        target={target}
        onClose={() => setSelectedEvidence(null)}
      />
    </Card>
  )
}

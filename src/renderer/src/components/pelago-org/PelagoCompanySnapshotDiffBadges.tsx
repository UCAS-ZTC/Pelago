// Diff summary badge strip inside PelagoSnapshotImportPreviewPanel.
import { Badge } from '@/components/ui/badge'
import { useTranslate } from '@/i18n/use-translate'
import type { PelagoSnapshotPreviewSummary } from './pelago-company-snapshot-import'

export function PelagoSnapshotDiffBadges({
  diff
}: {
  diff: PelagoSnapshotPreviewSummary
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <div className="flex flex-wrap gap-1.5">
      {diff.modelOverridesCount > 0 ? (
        <Badge variant="outline">
          {t('pelago.snapshot.diffOverrides', '{{count}} model override(s)', {
            count: diff.modelOverridesCount
          })}
        </Badge>
      ) : null}
      {diff.willUpdateGovernance ? (
        <Badge variant="secondary">
          {t('pelago.snapshot.diffGovernance', 'Governance settings')}
        </Badge>
      ) : null}
      {diff.willUpdateDefaults ? (
        <Badge variant="secondary">{t('pelago.snapshot.diffDefaults', 'Shared defaults')}</Badge>
      ) : null}
      {diff.willUpdateSoul ? <Badge variant="secondary">SOUL.md</Badge> : null}
      {diff.willUpdateMemory ? (
        <Badge variant="secondary">
          {diff.memoryFactsToAdd > 0 ? `MEMORY.md (+${diff.memoryFactsToAdd})` : 'MEMORY.md'}
        </Badge>
      ) : null}
      {diff.sharedTopicsToAdd > 0 || diff.sharedTopicsToUpdate > 0 ? (
        <Badge variant="outline">
          <span className="tabular-nums">
            {t('pelago.snapshot.diffTopics', 'Topics: +{{add}} / ~{{update}}', {
              add: diff.sharedTopicsToAdd,
              update: diff.sharedTopicsToUpdate
            })}
          </span>
        </Badge>
      ) : null}
      {diff.sharedSkillsToAdd > 0 || diff.sharedSkillsToUpdate > 0 ? (
        <Badge variant="outline">
          <span className="tabular-nums">
            {t('pelago.snapshot.diffSharedSkills', 'Shared skills: +{{add}} / ~{{update}}', {
              add: diff.sharedSkillsToAdd,
              update: diff.sharedSkillsToUpdate
            })}
          </span>
        </Badge>
      ) : null}
      {diff.botsToAdd > 0 || diff.botsToUpdate > 0 ? (
        <Badge variant="outline">
          <span className="tabular-nums">
            {t('pelago.snapshot.diffEmployees', 'Employees: +{{add}} / ~{{update}}', {
              add: diff.botsToAdd,
              update: diff.botsToUpdate
            })}
          </span>
        </Badge>
      ) : null}
      {diff.willUpdateCompanyPolicy ? (
        <Badge variant="secondary">
          {t('pelago.snapshot.diffCompanyPolicy', 'Routing policy')}
        </Badge>
      ) : null}
      {diff.modelFabricProvidersToAdd > 0 || diff.modelFabricProvidersToUpdate > 0 ? (
        <Badge variant="outline">
          <span className="tabular-nums">
            {t('pelago.snapshot.diffProviders', 'Providers: +{{add}} / ~{{update}}', {
              add: diff.modelFabricProvidersToAdd,
              update: diff.modelFabricProvidersToUpdate
            })}
          </span>
        </Badge>
      ) : null}
      {diff.modelFabricRouteGroupsToAdd > 0 || diff.modelFabricRouteGroupsToUpdate > 0 ? (
        <Badge variant="outline">
          <span className="tabular-nums">
            {t('pelago.snapshot.diffRouteGroups', 'Route groups: +{{add}} / ~{{update}}', {
              add: diff.modelFabricRouteGroupsToAdd,
              update: diff.modelFabricRouteGroupsToUpdate
            })}
          </span>
        </Badge>
      ) : null}
      {diff.a2aPeersToAdd > 0 || diff.a2aPeersToUpdate > 0 ? (
        <Badge variant="outline">
          <span className="tabular-nums">
            {t('pelago.snapshot.diffA2aPeers', 'A2A Peers: +{{add}} / ~{{update}}', {
              add: diff.a2aPeersToAdd,
              update: diff.a2aPeersToUpdate
            })}
          </span>
        </Badge>
      ) : null}
      {diff.remoteAgentPipelineCount > 0 ? (
        <Badge variant="outline">
          <span className="tabular-nums">
            {t('pelago.snapshot.diffRemoteSteps', '{{count}} remote A2A pipeline(s)', {
              count: diff.remoteAgentPipelineCount
            })}
          </span>
        </Badge>
      ) : null}
      {diff.scheduledPipelineCount > 0 ? (
        <Badge variant="outline">
          <span className="tabular-nums">
            {t('pelago.snapshot.diffSchedulesDisarmed', '{{count}} schedule(s) (imported off)', {
              count: diff.scheduledPipelineCount
            })}
          </span>
        </Badge>
      ) : null}
    </div>
  )
}

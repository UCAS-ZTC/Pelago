// Connected container for Briefing Home Card 2 ("Yesterday to Today") wiring file open, briefing card, delegation & evidence drawers.
import { useState } from 'react'
import { toast } from 'sonner'
import { openAutomationsRunsPage } from '@/components/automations/overview/automatic-work-requests'
import { openUnifiedRunItem } from '@/components/automations/runs/unified-runs-open'
import { PelagoEvidenceDrawer } from '@/components/pelago-evidence/PelagoEvidenceDrawer'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { openLocalDeliverableOrReveal } from '@/lib/safe-deliverable-file-open'
import { useAppStore } from '@/store/index'
import type { UnifiedRunItem } from '../../../../shared/automations/unified-run-history'
import type { Bot } from '../../../../shared/bot-types'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type { PelagoDelegationRecord } from '../../../../shared/ztc-bots/pelago-delegation-contract'
import type { ZtcEvidenceRef } from '../../../../shared/ztc-bots/pelago-verified-artifact-contract'
import type { ZtcCardRecord } from '../../../../shared/ztc-cards/ztc-card-types'
import { matterOfResult } from '../pelago-matter/pelago-matter-of-row'
import { openPelagoMatter } from '../pelago-matter/pelago-matter-open'
import { PelagoDelegationResultDialog } from '../pelago-org/PelagoDelegationResultDialog'
import { cannotReadSingleTasks, fetchPelagoDelegation } from '../pelago-org/pelago-delegation-read-client'
import { requestPelagoOrgRailNavigation } from '../pelago-org/pelago-org-rail-navigation'
import type { PelagoOrgRpcTarget } from '../pelago-org/pelago-org-client'
import { usePelagoDelegationActions } from '../pelago-org/use-pelago-delegation-actions'
import { PelagoBriefingDigestDialog } from './PelagoBriefingDigestDialog'
import { PelagoBriefingRecentResultsCardView } from './PelagoBriefingRecentResultsCardView'
import type { ActiveDrillDown } from './ZtcCardDrillDownView'
import type {
  BriefingRecentDeliverable,
  BriefingRecentResultRow
} from './pelago-briefing-recent-results-model'
import type { ZtcCardsRuntimeTarget } from './ztc-cards-client'

export { PelagoBriefingRecentResultsCardView } from './PelagoBriefingRecentResultsCardView'

async function openDeliverableFile(
  file: BriefingRecentDeliverable,
  canOpenLocalFile: boolean,
  onOpenArtifact: (evidence: ZtcEvidenceRef, title: string) => void,
  t: Translate
): Promise<void> {
  if (file.path && canOpenLocalFile) {
    if (await openLocalDeliverableOrReveal(file.path)) {
      return
    }
    try {
      await window.api.ui.writeClipboardText(file.path)
      toast.info(
        t(
          'pelago.org.delegation.openDeliverableFallbackCopied',
          'Could not open file directly; copied its path instead.'
        )
      )
      return
    } catch {
      toast.error(t('pelago.feedback.copyFailed', 'Could not copy to clipboard.'))
      return
    }
  }
  if (file.artifactId) {
    onOpenArtifact({ artifactId: file.artifactId }, file.name)
    return
  }
  if (file.path) {
    try {
      await window.api.ui.writeClipboardText(file.path)
      toast.success(t('pelago.org.delegation.copiedDeliverablePath', 'Copied deliverable file path.'))
    } catch {
      toast.error(t('pelago.feedback.copyFailed', 'Could not copy to clipboard.'))
    }
  }
}

export function PelagoBriefingRecentResultsCard({
  hostId,
  target,
  offline,
  bots,
  botNameById,
  rows,
  doneCount,
  failedCount,
  countsExact = true,
  hasLoaded = true,
  loading,
  error,
  partialError,
  onRetry,
  onRefreshOrg,
  onRefreshCards,
  onSelectDrillDown
}: {
  hostId: ExecutionHostId
  target: ZtcCardsRuntimeTarget & PelagoOrgRpcTarget
  offline: boolean
  bots: readonly Bot[]
  botNameById: ReadonlyMap<string, string>
  rows: readonly BriefingRecentResultRow[]
  doneCount: number
  failedCount: number
  countsExact?: boolean
  hasLoaded?: boolean
  loading: boolean
  error: string | null
  partialError?: string | null
  onRetry: () => void
  onRefreshOrg: () => Promise<void>
  onRefreshCards: () => Promise<void>
  onSelectDrillDown: (active: ActiveDrillDown) => void
}): React.JSX.Element {
  const t = useTranslate()
  const [openDigestCard, setOpenDigestCard] = useState<ZtcCardRecord | null>(null)
  const [openDelegation, setOpenDelegation] = useState<PelagoDelegationRecord | null>(null)
  const [openEvidence, setOpenEvidence] = useState<{
    evidence: ZtcEvidenceRef
    title: string
  } | null>(null)
  const delegationActions = usePelagoDelegationActions(target, onRefreshOrg)

  const openRun = async (run: UnifiedRunItem): Promise<void> => {
    if (run.openTarget.kind === 'delegation') {
      try {
        const task = await fetchPelagoDelegation(run.openTarget.delegationId, target)
        if (task) {
          setOpenDelegation(task)
          return
        }
      } catch (error) {
        // An older host can only show the page the task is on.
        if (!cannotReadSingleTasks(error)) {
          toast.error(t('pelago.briefing.results.openFailed', 'Could not open this result. Try again.'))
          return
        }
      }
    }
    openUnifiedRunItem(run, {
      bots,
      rows: [],
      setPageView: () => {},
      selectAutomationRow: () => {},
      setPendingAutomationRunNavigation: (nav) =>
        useAppStore.getState().setPendingAutomationRunNavigation(nav),
      setIsDetailOpen: () => {}
    })
  }

  const openOwnPlace = (row: BriefingRecentResultRow) => {
    if (row.source === 'daily_briefing' && row.briefingCard) {
      setOpenDigestCard(row.briefingCard)
      return
    }
    if (row.source === 'artifact' && row.artifact) {
      setOpenEvidence({
        evidence: {
          artifactId: row.artifact.artifactId,
          verdict: row.artifact.verification.verdict
        },
        title: row.artifact.title
      })
      return
    }
    if (row.delegation) {
      setOpenDelegation(row.delegation)
      return
    }
    if (row.unifiedRun) {
      void openRun(row.unifiedRun)
    }
  }

  const handleOpenRow = (row: BriefingRecentResultRow) => {
    const ref = matterOfResult(row)
    if (ref) {
      openPelagoMatter({ hostId, ref, otherwise: () => openOwnPlace(row) })
    } else {
      openOwnPlace(row)
    }
  }

  const handleOpenDeliverable = (row: BriefingRecentResultRow) => {
    if (!row.deliverable) {
      return
    }
    void openDeliverableFile(
      row.deliverable,
      target.kind === 'local',
      (evidence, title) => setOpenEvidence({ evidence, title }),
      t
    )
  }

  return (
    <>
      <PelagoBriefingRecentResultsCardView
        rows={rows}
        doneCount={doneCount}
        failedCount={failedCount}
        countsExact={countsExact}
        offline={offline}
        hasLoaded={hasLoaded}
        loading={loading}
        error={error}
        partialError={partialError}
        onOpenAllResults={() => openAutomationsRunsPage()}
        onOpenRow={handleOpenRow}
        onOpenDeliverable={handleOpenDeliverable}
        onRetry={onRetry}
      />

      <PelagoBriefingDigestDialog
        card={openDigestCard}
        ownerLabel={
          openDigestCard
            ? (botNameById.get(openDigestCard.ownerBotId) ?? t('pelago.briefing.results.systemActor', 'Pelago'))
            : ''
        }
        offline={offline}
        target={target}
        onSelectDrillDown={(drillDown) => {
          if (openDigestCard) {
            onSelectDrillDown({ card: openDigestCard, drillDown })
          }
        }}
        onChanged={() => void onRefreshCards()}
        onClose={() => setOpenDigestCard(null)}
      />

      {openDelegation ? (
        <PelagoDelegationResultDialog
          key={openDelegation.delegationId}
          item={delegationActions.newestOf(openDelegation)}
          assigneeName={botNameById.get(openDelegation.assigneeBotId) ?? openDelegation.assigneeBotId}
          target={target}
          busy={delegationActions.busyIds.has(openDelegation.delegationId)}
          onAction={(action, feedback) =>
            delegationActions.act(delegationActions.newestOf(openDelegation), action, feedback)
          }
          onCodeAccepted={() => void onRefreshOrg()}
          onOpenOrganization={() => {
            const id = openDelegation.delegationId
            setOpenDelegation(null)
            requestPelagoOrgRailNavigation({
              tab: 'approvals',
              focus: 'delegations',
              delegationId: id
            })
            useAppStore.getState().openZtcDashboardPage('org')
          }}
          onClose={() => setOpenDelegation(null)}
        />
      ) : null}

      <PelagoEvidenceDrawer
        evidence={openEvidence?.evidence ?? null}
        title={openEvidence?.title}
        hostId={hostId}
        target={target}
        onClose={() => setOpenEvidence(null)}
      />
    </>
  )
}

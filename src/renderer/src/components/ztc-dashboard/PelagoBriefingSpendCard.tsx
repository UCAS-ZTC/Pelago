// Connected container for Briefing Home Card 3 ("Spend & Anomalies") wiring anomaly jumps and the Daily Breakdown dialog.
import { useState } from 'react'
import { openAutomationsRunsPage } from '@/components/automations/overview/automatic-work-requests'
import { openBotAutomation } from '@/components/bots/bot-automation-open'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import { PelagoBriefingDailySpendDialog } from './PelagoBriefingDailySpendDialog'
import { PelagoBriefingSpendCardView } from './PelagoBriefingSpendCardView'
import type {
  BriefingSpendAnomaly,
  BriefingSpendViewModel
} from './pelago-briefing-spend-model'

export { PelagoBriefingSpendCardView } from './PelagoBriefingSpendCardView'

export function PelagoBriefingSpendCard({
  hostId,
  viewModel,
  offline = false,
  hasLoaded = true,
  loading,
  error,
  onRetry,
  onOpenModelRegistry
}: {
  hostId: ExecutionHostId
  viewModel: BriefingSpendViewModel
  offline?: boolean
  hasLoaded?: boolean
  loading: boolean
  error: string | null
  onRetry: () => void
  onOpenModelRegistry: () => void
}): React.JSX.Element {
  const [dailyOpen, setDailyOpen] = useState(false)

  const handleClickAnomaly = (anomaly: BriefingSpendAnomaly) => {
    if (anomaly.kind === 'failing_schedule') {
      openBotAutomation(hostId, anomaly.automationId, anomaly.runId)
      return
    }
    if (anomaly.kind === 'budget_alert') {
      onOpenModelRegistry()
      return
    }
    openAutomationsRunsPage()
  }

  return (
    <>
      <PelagoBriefingSpendCardView
        viewModel={viewModel}
        offline={offline}
        hasLoaded={hasLoaded}
        loading={loading}
        error={error}
        onOpenDailyDetails={() => setDailyOpen(true)}
        onClickAnomaly={handleClickAnomaly}
        onRetry={onRetry}
      />
      <PelagoBriefingDailySpendDialog
        open={dailyOpen}
        viewModel={viewModel}
        onOpenChange={setDailyOpen}
        onOpenModelRegistry={onOpenModelRegistry}
      />
    </>
  )
}

// Interactive component fixtures for Briefing Home covering normal, busy (80), clear, error, empty, paused, narrow, and light/dark themes.
import { useMemo, useState } from 'react'
import { defineFixture } from '@/component-fixtures/component-fixture'
import { AutomationEmergencyStopBanner } from '@/components/automations/emergency-stop/AutomationEmergencyStopBanner'
import type { UseAutomationEmergencyStopResult } from '@/components/automations/emergency-stop/use-automation-emergency-stop'
import { useTranslate } from '@/i18n/use-translate'
import { PelagoBriefingHeader } from '@/pelago-shell/PelagoBriefingEmptyAndHeader'
import { PelagoBriefingBoardLayout } from './PelagoBriefingBoardLayout'
import { PelagoBriefingDailySpendDialog } from './PelagoBriefingDailySpendDialog'
import { PelagoBriefingDecisionsCardView } from './PelagoBriefingDecisionsCard'
import { PelagoBriefingEmergencyStopButton } from './PelagoBriefingEmergencyStopButton'
import { PelagoBriefingRecentResultsCardView } from './PelagoBriefingRecentResultsCard'
import { PelagoBriefingSpendCardView } from './PelagoBriefingSpendCard'
import type { BriefingDecisionFilter } from './pelago-briefing-decisions-model'
import {
  buildBriefingFixtureData,
  type BriefingFixtureScene
} from './pelago-briefing-home-fixture-data'

function makeFixtureStopController(scene: BriefingFixtureScene): UseAutomationEmergencyStopResult {
  const status =
    scene === 'error'
      ? {
          stopped: true,
          unreadable: true,
          unreadableReason: 'Could not read pause status',
          stoppedAt: null,
          stoppedByKind: null,
          stoppedByBotId: null,
          stoppedByName: null,
          reason: null,
          resumedAt: null,
          updatedAt: Date.now(),
          heldCount: 0,
          heldEventsCount: 0,
          heldOnceCount: 0,
          heldItems: [],
          replayingHeld: false
        }
      : scene === 'paused'
        ? {
            stopped: true,
            unreadable: false,
            stoppedAt: Date.UTC(2026, 11, 31, 9, 30),
            stoppedByKind: 'owner' as const,
            stoppedByBotId: null,
            stoppedByName: 'Founder',
            reason: null,
            resumedAt: null,
            updatedAt: Date.now(),
            heldCount: 2,
            heldEventsCount: 1,
            heldOnceCount: 1,
            heldItems: [],
            replayingHeld: false
          }
        : {
            stopped: false,
            unreadable: false,
            stoppedAt: null,
            stoppedByKind: null,
            stoppedByBotId: null,
            stoppedByName: null,
            reason: null,
            resumedAt: null,
            updatedAt: Date.now(),
            heldCount: 0,
            heldEventsCount: 0,
            heldOnceCount: 0,
            heldItems: [],
            replayingHeld: false
          }
  return {
    status,
    loading: false,
    saving: false,
    refresh: async () => {},
    stopAll: async () => true,
    resumeAll: async () => true
  }
}

function BriefingHomeFixtureStage({
  scene,
  darkPreview = false
}: {
  scene: BriefingFixtureScene
  darkPreview?: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const [filter, setFilter] = useState<BriefingDecisionFilter>('all')
  const [dailyOpen, setDailyOpen] = useState(false)
  const data = useMemo(() => buildBriefingFixtureData(scene, t), [scene, t])
  const stopController = useMemo(() => makeFixtureStopController(scene), [scene])
  const isError = scene === 'error'

  return (
    <div
      className={
        darkPreview
          ? 'dark flex min-h-[760px] flex-col gap-4 bg-background p-6 text-foreground'
          : 'flex min-h-[760px] flex-col gap-4 bg-background p-6 text-foreground'
      }
    >
      <PelagoBriefingHeader
        hostId="local"
        botCount={8}
        pendingApprovalCount={data.decisionCounts.all}
        activeDelegationCount={0}
        showOverview={false}
        refreshBusy={false}
        briefingDateText="Dec 31 · Thu"
        emergencyStopSlot={
          <PelagoBriefingEmergencyStopButton controller={stopController} offline={false} />
        }
        onToggleOverview={() => {}}
        onRefresh={() => {}}
      />

      <AutomationEmergencyStopBanner controller={stopController} offline={false} />

      <PelagoBriefingBoardLayout
        decisions={
          <PelagoBriefingDecisionsCardView
            entries={data.decisionEntries}
            counts={data.decisionCounts}
            filter={filter}
            loading={false}
            error={isError ? 'Failed to fetch pending items' : null}
            onSelectFilter={setFilter}
            onOpenAll={() => {}}
            onOpenItem={() => {}}
            onRetry={() => {}}
          />
        }
        recentResults={
          <PelagoBriefingRecentResultsCardView
            rows={data.resultsRows}
            doneCount={data.doneCount}
            failedCount={data.failedCount}
            loading={false}
            error={isError ? 'Failed to fetch recent results' : null}
            onOpenAllResults={() => {}}
            onOpenRow={() => {}}
            onOpenDeliverable={() => {}}
            onRetry={() => {}}
          />
        }
        spend={
          <PelagoBriefingSpendCardView
            viewModel={data.spendViewModel}
            loading={false}
            error={isError ? 'Failed to fetch daily spend' : null}
            onOpenDailyDetails={() => setDailyOpen(true)}
            onClickAnomaly={() => {}}
            onRetry={() => {}}
          />
        }
      />

      <PelagoBriefingDailySpendDialog
        open={dailyOpen}
        viewModel={data.spendViewModel}
        onOpenChange={setDailyOpen}
        onOpenModelRegistry={() => {}}
      />
    </div>
  )
}

export const normalWide = defineFixture({
  width: 1320,
  render: () => <BriefingHomeFixtureStage scene="normal" />
})

export const normalDark = defineFixture({
  width: 1320,
  render: () => <BriefingHomeFixtureStage scene="normal" darkPreview />
})

export const busy80 = defineFixture({
  width: 1320,
  render: () => <BriefingHomeFixtureStage scene="busy" />
})

export const clearNoAnomalies = defineFixture({
  width: 1320,
  render: () => <BriefingHomeFixtureStage scene="clear" />
})

export const readError = defineFixture({
  width: 1320,
  render: () => <BriefingHomeFixtureStage scene="error" />
})

export const allEmpty = defineFixture({
  width: 1320,
  render: () => <BriefingHomeFixtureStage scene="empty" />
})

export const paused = defineFixture({
  width: 1320,
  render: () => <BriefingHomeFixtureStage scene="paused" />
})

export const narrow900 = defineFixture({
  width: 840,
  render: () => <BriefingHomeFixtureStage scene="normal" />
})

export const singleColumn = defineFixture({
  width: 560,
  render: () => <BriefingHomeFixtureStage scene="normal" />
})

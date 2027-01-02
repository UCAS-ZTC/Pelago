// Unified Shared Bot Hub (~/.pelago/bots/_shared): the pages under "Policies & Knowledge", and models and tools.
import React, { Suspense, useMemo, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { lazyWithPreload } from '@/app-shell/startup/lazy-with-retry'
import { RecoverableRenderErrorBoundary } from '@/components/error-boundaries/RecoverableRenderErrorBoundary'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { PelagoMemoryScopeChoice } from '@/components/pelago-org/PelagoMemoryScopeChoice'
import { ownBotHost } from '@/lib/bot-hosts'
import type { ZtcSharedHubTab } from '@/store/slices/ui/ui-slice-contract-core'
import { parseBotMemoryFacts } from '../../../../../../shared/bot-memory-lines'
import { normalizeExecutionHostId } from '../../../../../../shared/execution-host/execution-host'
import type { Bot } from '../../../../../../shared/bot-types'
import type { PelagoDepartmentRecord } from '../../../../../../shared/ztc-bots/pelago-department-schema'
import { PelagoPageRefreshButton } from './PelagoPageRefreshButton'
import { PelagoSharedBrainSideRail } from './PelagoSharedBrainSideRail'
import { PelagoTeamOpsQuickInitCard } from './PelagoTeamOpsQuickInitCard'
import { ZtcSharedMemoryTab } from './ZtcSharedMemoryTab'
import { ZtcSharedSoulEditor } from './ZtcSharedSoulEditor'
import { useZtcSharedHubState } from './use-ztc-shared-hub-state'
import type { ZtcSharedRuntimeTarget } from './ztc-shared-bot-client'

const LazyToolsPage = lazyWithPreload(
  () => import('@/components/tools-page/ToolsPage').then((module) => ({ default: module.ToolsPage })),
  { reloadKey: 'pelago-shared-vault' }
)

const LazyPelagoModelRegistryHubTab = lazyWithPreload(
  () =>
    import('./PelagoModelRegistryHubTab').then((module) => ({
      default: module.PelagoModelRegistryHubTab
    })),
  { reloadKey: 'pelago-shared-models' }
)

const LazyZtcSharedDefaultsTab = lazyWithPreload(
  () =>
    import('./ZtcSharedDefaultsTab').then((module) => ({
      default: module.ZtcSharedDefaultsTab
    })),
  { reloadKey: 'pelago-shared-defaults' }
)

function SharedBrainTabFallback(): React.JSX.Element {
  return (
    <div
      aria-busy="true"
      className="flex min-h-32 flex-1 items-center justify-center rounded-xl border border-border/60 bg-card/40 p-6 text-xs text-muted-foreground"
    >
      <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden />
    </div>
  )
}

const NO_DEPARTMENTS: readonly PelagoDepartmentRecord[] = []

export function ZtcSharedBotHubCard({
  hostId,
  bots,
  target,
  departments = NO_DEPARTMENTS,
  renderDepartmentMemory,
  renderApprovalRules,
  activeTab,
  onTabChange,
  inTopBar = false,
  offline
}: {
  hostId?: string
  bots?: readonly Bot[]
  target?: ZtcSharedRuntimeTarget
  departments?: readonly PelagoDepartmentRecord[]
  /** The memory of one department, which reads its own text. */
  renderDepartmentMemory?: (scope: {
    deptId: string | null
    onSelect: (deptId: string | null) => void
  }) => React.ReactNode
  /** The page of approval rules, which reads its own data; the number grows with every "Refresh". */
  renderApprovalRules?: (refreshSignal: number) => React.ReactNode
  activeTab: ZtcSharedHubTab
  onTabChange?: (tab: ZtcSharedHubTab) => void
  inTopBar?: boolean
  offline?: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const [refreshTick, setRefreshTick] = useState(0)
  const [deptId, setDeptId] = useState<string | null>(null)
  const currentTab: ZtcSharedHubTab =
    (activeTab === 'departments' && (!renderDepartmentMemory || departments.length === 0)) ||
    (activeTab === 'approvals' && !renderApprovalRules)
      ? 'memory'
      : activeTab
  const targetEnvId = target && target.kind === 'environment' ? target.environmentId : null
  const targetKey = targetEnvId ? `env:${targetEnvId}` : 'local'
  const hasTarget = target !== undefined
  const stableTarget = useMemo<ZtcSharedRuntimeTarget | undefined>(
    () =>
      targetEnvId
        ? { kind: 'environment', environmentId: targetEnvId }
        : hasTarget
          ? ownBotHost().target
          : undefined,
    [hasTarget, targetEnvId]
  )

  const {
    data,
    setData,
    soulDraft,
    setSoulDraft,
    soulConflict,
    soulRestored,
    draftProtection,
    loading,
    savingSoul,
    error,
    load,
    handleSaveSoul,
    handleOverwriteConflict,
    handleReloadConflict,
    handleDiscardSoul
  } = useZtcSharedHubState({ hostId, stableTarget, targetKey, offline })

  const handleRefresh = () => {
    setRefreshTick((n) => n + 1)
    void load()
  }
  const selectMemoryOf = (next: string | null): void => {
    setDeptId(next)
    onTabChange?.(next === null ? 'memory' : 'departments')
  }

  const factCount = useMemo(() => (data ? parseBotMemoryFacts(data.memory).length : 0), [data])

  const soulEditor = data ? (
    <ZtcSharedSoulEditor
      folder={data.folder}
      soulDraft={soulDraft}
      savedSoul={data.soul}
      saving={savingSoul}
      offline={offline}
      frameless
      conflict={soulConflict}
      restored={soulRestored}
      protection={draftProtection}
      onChange={setSoulDraft}
      onSave={() => void handleSaveSoul()}
      onDiscard={handleDiscardSoul}
      onOverwriteConflict={handleOverwriteConflict}
      onReloadConflict={handleReloadConflict}
    />
  ) : null

  const statusFallback =
    loading && !data ? (
      <div className="flex items-center gap-2 rounded-xl border border-border/70 bg-card/50 px-4 py-8 text-xs text-muted-foreground">
        <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden />
        {t('ztc.shared.loading', 'Loading…')}
      </div>
    ) : error ? (
      <div
        role="alert"
        className="flex items-center justify-between gap-3 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2.5 text-xs text-destructive"
      >
        <span>{error}</span>
        <Button type="button" size="xs" variant="outline" onClick={() => void load()}>
          {t('ztc.shared.retry', 'Retry')}
        </Button>
      </div>
    ) : null

  const memoryNode = data ? (
    <ZtcSharedMemoryTab
      folder={data.folder}
      memory={data.memory}
      topics={data.topics}
      bots={bots}
      provenanceByFact={data.memoryProvenanceByFact}
      hostId={hostId ? (normalizeExecutionHostId(hostId) ?? undefined) : undefined}
      target={stableTarget}
      offline={offline}
      onReload={() => load()}
    />
  ) : null
  const defaultsNode = data ? (
    <Suspense fallback={<SharedBrainTabFallback />}>
      <LazyZtcSharedDefaultsTab
        defaults={data.defaults}
        target={stableTarget}
        offline={offline}
        bots={bots}
        onUpdated={(next) => setData((prev) => (prev ? { ...prev, defaults: next } : prev))}
      />
    </Suspense>
  ) : null
  const modelsNode = data ? (
    <RecoverableRenderErrorBoundary
      boundaryId="pelago.shared.models"
      surface="page"
      compact
      resetKey={`${targetKey}:models`}
    >
      <Suspense fallback={<SharedBrainTabFallback />}>
        <LazyPelagoModelRegistryHubTab
          target={stableTarget}
          folder={data.folder}
          offline={offline}
          refreshSignal={refreshTick}
        />
      </Suspense>
    </RecoverableRenderErrorBoundary>
  ) : null

  const toolsNode = (
    <RecoverableRenderErrorBoundary
      boundaryId="pelago.shared.tools"
      surface="page"
      compact
      resetKey={`${targetKey}:tools`}
    >
      <Suspense fallback={<SharedBrainTabFallback />}>
        <LazyToolsPage key={targetKey} bots={bots} target={stableTarget} refreshSignal={refreshTick} />
      </Suspense>
    </RecoverableRenderErrorBoundary>
  )

  // Tools and approval rules stand by themselves: they do not wait for the shared notes.
  const isAlone = currentTab === 'tools' || currentTab === 'approvals'
  const hasSidePanel = currentTab === 'instructions' || currentTab === 'memory'
  const page =
    currentTab === 'tools' ? (
      toolsNode
    ) : currentTab === 'approvals' ? (
      renderApprovalRules?.(refreshTick)
    ) : !data ? null : currentTab === 'models' ? (
      modelsNode
    ) : currentTab === 'defaults' ? (
      defaultsNode
    ) : currentTab === 'departments' ? (
      renderDepartmentMemory?.({ deptId, onSelect: selectMemoryOf })
    ) : (
      <>
        {/* Writes the company policies, so it stands where they are. */}
        {currentTab === 'instructions' ? (
          <PelagoTeamOpsQuickInitCard
            hostId={hostId ?? targetKey}
            target={stableTarget}
            soul={data.soul}
            soulSignature={data.soulSignature}
            schedule={data.defaults.operatingDigestSchedule}
            offline={offline}
            onApplied={({ soulText, soulSignature: nextSig, schedule }) => {
              setData((prev) =>
                prev
                  ? {
                      ...prev,
                      soul: soulText,
                      soulSignature: nextSig ?? prev.soulSignature,
                      defaults: {
                        ...prev.defaults,
                        operatingDigestSchedule: {
                          ...prev.defaults.operatingDigestSchedule,
                          ...schedule
                        }
                      }
                    }
                  : prev
              )
              setSoulDraft(soulText)
            }}
          />
        ) : (
          <PelagoMemoryScopeChoice
            departments={renderDepartmentMemory ? departments : NO_DEPARTMENTS}
            deptId={null}
            onSelect={selectMemoryOf}
          />
        )}
        {currentTab === 'instructions' ? soulEditor : memoryNode}
      </>
    )

  return (
    <div data-pelago-shared-brain="" className="flex min-h-full w-full min-w-0 flex-1 flex-col gap-4">
      {/* The list of tools has its own button, which also asks every address again. */}
      {currentTab === 'tools' ? null : (
        <PelagoPageRefreshButton
          inTopBar={inTopBar}
          busy={loading}
          offline={offline}
          onRefresh={handleRefresh}
        />
      )}
      {isAlone ? null : statusFallback}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-5 @[58rem]/team-pane:flex-row">
        <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-4">
          <RecoverableRenderErrorBoundary
            boundaryId={`pelago.shared.${currentTab}`}
            surface="page"
            compact
            resetKey={`${targetKey}:${currentTab}`}
          >
            {page}
          </RecoverableRenderErrorBoundary>
        </div>
        {data && hasSidePanel ? (
          <div className="min-w-0 shrink-0 @[58rem]/team-pane:w-72">
            <RecoverableRenderErrorBoundary
              boundaryId="pelago.shared.side-rail"
              surface="sidebar"
              compact
              resetKey={`${targetKey}:${currentTab}`}
            >
              <PelagoSharedBrainSideRail
                hostId={hostId ? (normalizeExecutionHostId(hostId) ?? undefined) : undefined}
                target={stableTarget}
                bots={bots}
                defaults={data.defaults}
                sharedSkillCount={data.sharedSkills.length}
                factCount={factCount}
                topicCount={data.topics.length}
                soulChars={soulDraft.length}
                folder={data.folder}
                offline={offline}
                onDefaultsUpdated={(next) =>
                  setData((prev) => (prev ? { ...prev, defaults: next } : prev))
                }
                onSelectTab={(tab) => onTabChange?.(tab)}
              />
            </RecoverableRenderErrorBoundary>
          </div>
        ) : null}
      </div>
    </div>
  )
}

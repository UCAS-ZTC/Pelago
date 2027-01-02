// Unified Shared Bot Hub (~/.orca/bots/_shared): frameless 2-col knowledge OS in Pelago Company Desk.
import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { lazyWithPreload } from '@/app-shell/startup/lazy-with-retry'
import { RecoverableRenderErrorBoundary } from '@/components/error-boundaries/RecoverableRenderErrorBoundary'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { ownBotHost } from '@/lib/bot-hosts'
import type { ZtcSharedHubTab } from '@/store/slices/ui/ui-slice-contract-core'
import { parseBotMemoryFacts } from '../../../../../../shared/bot-memory-lines'
import { normalizeExecutionHostId } from '../../../../../../shared/execution-host/execution-host'
import type { Bot } from '../../../../../../shared/bot-types'
import { PelagoSharedBrainSideRail } from './PelagoSharedBrainSideRail'
import { PelagoTeamOpsQuickInitCard } from './PelagoTeamOpsQuickInitCard'
import {
  PelagoSharedBrainInlineTabs,
  PelagoSharedBrainTopBarActions
} from './PelagoSharedBrainTopBarActions'
import { ZtcSharedMemoryTab } from './ZtcSharedMemoryTab'
import { ZtcSharedSoulEditor } from './ZtcSharedSoulEditor'
import { useZtcSharedHubState } from './use-ztc-shared-hub-state'
import type { ZtcSharedRuntimeTarget } from './ztc-shared-bot-client'

const LazyPelagoCredentialVaultTab = lazyWithPreload(
  () =>
    import('./PelagoCredentialVaultTab').then((module) => ({
      default: module.PelagoCredentialVaultTab
    })),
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

export type ZtcSharedHubTabId = ZtcSharedHubTab

export function ZtcSharedBotHubCard({
  hostId,
  bots,
  target,
  hostPicker,
  departmentMemoriesSlot,
  renderApprovalRules,
  defaultTab = 'memory',
  activeTab,
  onTabChange,
  frameless = false,
  offline
}: {
  hostId?: string
  bots?: readonly Bot[]
  target?: ZtcSharedRuntimeTarget
  hostPicker?: React.ReactNode
  departmentMemoriesSlot?: React.ReactNode
  /** The page of approval rules, which reads its own data; the number grows with every "Refresh". */
  renderApprovalRules?: (refreshSignal: number) => React.ReactNode
  defaultTab?: ZtcSharedHubTabId
  activeTab?: ZtcSharedHubTabId
  onTabChange?: (tab: ZtcSharedHubTabId) => void
  frameless?: boolean
  offline?: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const memoryInputRef = useRef<HTMLInputElement>(null)
  const pendingFocusMemoryRef = useRef(false)
  const [internalTab, setInternalTab] = useState<ZtcSharedHubTabId>(defaultTab)
  const [refreshTick, setRefreshTick] = useState(0)
  const rawTab = activeTab ?? internalTab
  const currentTab: ZtcSharedHubTabId =
    (rawTab === 'departments' && !departmentMemoriesSlot) ||
    (rawTab === 'approvals' && !renderApprovalRules)
      ? 'memory'
      : rawTab
  const isApprovals = currentTab === 'approvals'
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
  const selectTab = useCallback(
    (next: ZtcSharedHubTabId) => {
      if (activeTab === undefined) {
        setInternalTab(next)
      }
      onTabChange?.(next)
    },
    [activeTab, onTabChange]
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

  useEffect(() => {
    if (!pendingFocusMemoryRef.current || currentTab !== 'memory' || !data) {
      return
    }
    const input = memoryInputRef.current
    if (!input) {
      return
    }
    pendingFocusMemoryRef.current = false
    input.scrollIntoView({ block: 'nearest' })
    if (!input.disabled) {
      input.focus()
    }
  }, [currentTab, data])

  const handleRefresh = () => {
    setRefreshTick((n) => n + 1)
    void load()
  }

  const factCount = useMemo(() => (data ? parseBotMemoryFacts(data.memory).length : 0), [data])
  const focusAddMemory = () => {
    if (currentTab === 'memory' && memoryInputRef.current) {
      memoryInputRef.current.scrollIntoView({ block: 'nearest' })
      if (!memoryInputRef.current.disabled) {
        memoryInputRef.current.focus()
      }
      return
    }
    pendingFocusMemoryRef.current = true
    selectTab('memory')
  }

  const soulEditor = data ? (
    <ZtcSharedSoulEditor
      folder={data.folder}
      soulDraft={soulDraft}
      savedSoul={data.soul}
      saving={savingSoul}
      offline={offline}
      frameless={frameless}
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
        {t('ztc.shared.loading', 'Loading Shared Brain…')}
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
      inputRef={memoryInputRef}
      onReload={() => load()}
    />
  ) : null
  const defaultsNode = data ? (
    <Suspense fallback={<SharedBrainTabFallback />}>
      <LazyZtcSharedDefaultsTab
        folder={data.folder}
        defaults={data.defaults}
        sharedSkills={data.sharedSkills}
        target={stableTarget}
        offline={offline}
        frameless={frameless}
        hideInheritanceToggles
        onUpdated={(next) => setData((prev) => (prev ? { ...prev, defaults: next } : prev))}
        onSkillsChanged={() => load()}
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

  return (
    <div
      data-pelago-shared-brain={frameless ? 'frameless' : 'inline'}
      className="flex min-h-full w-full min-w-0 flex-1 flex-col gap-4"
    >
      <PelagoSharedBrainTopBarActions
        enabled={frameless}
        showAddMemory={
          Boolean(data) &&
          currentTab !== 'memory' &&
          currentTab !== 'models' &&
          currentTab !== 'vault' &&
          !isApprovals
        }
        loading={loading}
        offline={offline}
        onAddMemory={focusAddMemory}
        onRefresh={handleRefresh}
      />
      {!frameless ? (
        <PelagoSharedBrainInlineTabs
          currentTab={currentTab}
          hasDepartments={Boolean(departmentMemoriesSlot)}
          hasApprovals={Boolean(renderApprovalRules)}
          hostPicker={hostPicker}
          loading={loading}
          offline={offline}
          onSelectTab={selectTab}
          onRefresh={handleRefresh}
        />
      ) : null}
      {isApprovals ? null : statusFallback}
      {isApprovals ? (
        <div role="tabpanel" className="flex min-w-0 flex-1 flex-col">
          {renderApprovalRules?.(refreshTick)}
        </div>
      ) : data ? (
        <div role="tabpanel" className="flex min-h-0 min-w-0 flex-1 flex-col">
          {currentTab === 'models' ? (
            modelsNode
          ) : (
            <div className="grid min-h-0 flex-1 grid-cols-1 gap-4 @[58rem]/team-pane:grid-cols-[minmax(0,1fr)_clamp(18.5rem,22%,24rem)] @[58rem]/team-pane:items-stretch">
              <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-3">
                {currentTab !== 'vault' ? (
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
                ) : null}
                <RecoverableRenderErrorBoundary
                  boundaryId={`pelago.shared.${currentTab}`}
                  surface="page"
                  compact
                  resetKey={`${targetKey}:${currentTab}`}
                >
                  {currentTab === 'memory' ? (
                    memoryNode
                  ) : currentTab === 'instructions' ? (
                    soulEditor
                  ) : currentTab === 'departments' ? (
                    (departmentMemoriesSlot ?? null)
                  ) : currentTab === 'vault' ? (
                    <Suspense fallback={<SharedBrainTabFallback />}>
                      <LazyPelagoCredentialVaultTab
                        key={targetKey}
                        bots={bots}
                        target={stableTarget}
                        offline={offline}
                        refreshSignal={refreshTick}
                      />
                    </Suspense>
                  ) : (
                    defaultsNode
                  )}
                </RecoverableRenderErrorBoundary>
              </div>
              <div className="min-w-0 @[58rem]/team-pane:flex @[58rem]/team-pane:flex-col">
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
                    activeTab={currentTab}
                    offline={offline}
                    refreshSeq={refreshTick}
                    onDefaultsUpdated={(next) =>
                      setData((prev) => (prev ? { ...prev, defaults: next } : prev))
                    }
                    onOpenModels={() => selectTab('models')}
                    onSelectTab={selectTab}
                  />
                </RecoverableRenderErrorBoundary>
              </div>
            </div>
          )}
        </div>
      ) : null}
    </div>
  )
}

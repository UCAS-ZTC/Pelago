// Unified Shared Bot Hub (~/.orca/bots/_shared): frameless 2-col knowledge OS in Pelago Company Desk.
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { ownBotHost } from '@/lib/bot-hosts'
import { runWithFinally } from '@/lib/run-with-finally'
import type { ZtcSharedHubTab } from '@/store/slices/ui/ui-slice-contract-core'
import { parseBotMemoryFacts } from '../../../../../../shared/bot-memory-lines'
import { normalizeExecutionHostId } from '../../../../../../shared/execution-host/execution-host'
import type { Bot } from '../../../../../../shared/bot-types'
import { PelagoCredentialVaultTab } from './PelagoCredentialVaultTab'
import { PelagoModelRegistryHubTab } from './PelagoModelRegistryHubTab'
import { PelagoSharedBrainSideRail } from './PelagoSharedBrainSideRail'
import {
  PelagoSharedBrainInlineTabs,
  PelagoSharedBrainTopBarActions
} from './PelagoSharedBrainTopBarActions'
import { ZtcSharedDefaultsTab } from './ZtcSharedDefaultsTab'
import { ZtcSharedMemoryTab } from './ZtcSharedMemoryTab'
import { ZtcSharedSoulEditor } from './ZtcSharedSoulEditor'
import {
  readZtcSharedHub,
  saveZtcSharedSoul,
  type ZtcSharedHubData,
  type ZtcSharedRuntimeTarget
} from './ztc-shared-bot-client'

export type ZtcSharedHubTabId = ZtcSharedHubTab

export function ZtcSharedBotHubCard({
  hostId,
  bots,
  target,
  hostPicker,
  departmentMemoriesSlot,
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
  defaultTab?: ZtcSharedHubTabId
  activeTab?: ZtcSharedHubTabId
  onTabChange?: (tab: ZtcSharedHubTabId) => void
  frameless?: boolean
  offline?: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const tRef = useRef(t)
  useEffect(() => {
    tRef.current = t
  }, [t])
  const memoryInputRef = useRef<HTMLInputElement>(null)
  const pendingFocusMemoryRef = useRef(false)
  const [internalTab, setInternalTab] = useState<ZtcSharedHubTabId>(defaultTab)
  const rawTab = activeTab ?? internalTab
  const currentTab: ZtcSharedHubTabId =
    rawTab === 'departments' && !departmentMemoriesSlot ? 'memory' : rawTab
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
  const targetKeyRef = useRef(targetKey)
  useEffect(() => {
    targetKeyRef.current = targetKey
  }, [targetKey])
  const selectTab = useCallback(
    (next: ZtcSharedHubTabId) => {
      if (activeTab === undefined) {
        setInternalTab(next)
      }
      onTabChange?.(next)
    },
    [activeTab, onTabChange]
  )

  const [data, setData] = useState<ZtcSharedHubData | null>(null)
  const [soulDraft, setSoulDraft] = useState('')
  const [loading, setLoading] = useState(true)
  const [savingSoul, setSavingSoul] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [refreshTick, setRefreshTick] = useState(0)
  const dirtyRef = useRef(false)
  const mountedRef = useRef(true)
  const loadSeqRef = useRef(0)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const soulDirty = data !== null && soulDraft !== data.soul
  useEffect(() => {
    dirtyRef.current = soulDirty
  }, [soulDirty])

  const load = useCallback(
    async (preserveDirty = false) => {
      if (offline) {
        if (mountedRef.current) {
          setLoading(false)
        }
        return
      }
      const seq = ++loadSeqRef.current
      if (mountedRef.current) {
        setLoading(true)
        setError(null)
      }
      await runWithFinally(
        async () => {
          try {
            const hub = await readZtcSharedHub(stableTarget)
            if (!mountedRef.current || loadSeqRef.current !== seq) {
              return
            }
            setData(hub)
            if (!preserveDirty || !dirtyRef.current) {
              setSoulDraft(hub.soul)
            }
          } catch (err: unknown) {
            if (!mountedRef.current || loadSeqRef.current !== seq) {
              return
            }
            setError(
              err instanceof Error
                ? err.message
                : tRef.current('ztc.shared.loadFailed', 'Failed to load shared bot configuration')
            )
          }
        },
        () => {
          if (mountedRef.current && loadSeqRef.current === seq) {
            setLoading(false)
          }
        }
      )
    },
    [offline, stableTarget]
  )

  const prevLoadTargetRef = useRef(targetKey)
  useEffect(() => {
    const switchedTarget = prevLoadTargetRef.current !== targetKey
    prevLoadTargetRef.current = targetKey
    if (switchedTarget) {
      loadSeqRef.current += 1
      setData(null)
      setSoulDraft('')
      setSavingSoul(false)
      setError(null)
    }
    void load(!switchedTarget)
  }, [load, targetKey])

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
    void load(true)
  }

  const handleSaveSoul = async (): Promise<void> => {
    if (!data || offline) {
      return
    }
    const callTarget = targetKey
    setSavingSoul(true)
    await runWithFinally(
      async () => {
        try {
          const result = await saveZtcSharedSoul(soulDraft, data.soulSignature, stableTarget)
          if (!mountedRef.current || targetKeyRef.current !== callTarget) {
            return
          }
          if (!result.ok) {
            toast.error(
              t(
                'ztc.shared.soulConflict',
                'Shared SOUL.md changed on disk. Refreshed latest version.'
              )
            )
            setData((prev) =>
              prev ? { ...prev, soul: result.soul, soulSignature: result.soulSignature } : prev
            )
            setSoulDraft(result.soul)
            return
          }
          setData((prev) =>
            prev ? { ...prev, soul: soulDraft, soulSignature: result.soulSignature } : prev
          )
          toast.success(
            t(
              'ztc.shared.soulSaved',
              'Shared global instructions saved (hot-reloads on bots’ next turn)'
            )
          )
        } catch (err: unknown) {
          if (mountedRef.current && targetKeyRef.current === callTarget) {
            toast.error(
              err instanceof Error
                ? err.message
                : t('ztc.shared.soulSaveFailed', 'Could not save shared instructions')
            )
          }
        }
      },
      () => {
        if (mountedRef.current && targetKeyRef.current === callTarget) {
          setSavingSoul(false)
        }
      }
    )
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
      onChange={setSoulDraft}
      onSave={() => void handleSaveSoul()}
    />
  ) : null

  const statusFallback =
    loading && !data ? (
      <div className="flex items-center gap-2 rounded-xl border border-border/70 bg-card/50 px-4 py-8 text-xs text-muted-foreground">
        <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden />
        {t('ztc.shared.loading', 'Loading shared bot configuration…')}
      </div>
    ) : error ? (
      <div
        role="alert"
        className="flex items-center justify-between gap-3 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2.5 text-xs text-destructive"
      >
        <span>{error}</span>
        <Button type="button" size="xs" variant="outline" onClick={() => void load(true)}>
          {t('ztc.shared.retry', 'Retry')}
        </Button>
      </div>
    ) : null

  const memoryNode = data ? (
    <ZtcSharedMemoryTab
      memory={data.memory}
      topics={data.topics}
      bots={bots}
      provenanceByFact={data.memoryProvenanceByFact}
      hostId={hostId ? (normalizeExecutionHostId(hostId) ?? undefined) : undefined}
      target={stableTarget}
      offline={offline}
      inputRef={memoryInputRef}
      onReload={() => load(true)}
    />
  ) : null
  const defaultsNode = data ? (
    <ZtcSharedDefaultsTab
      folder={data.folder}
      defaults={data.defaults}
      sharedSkills={data.sharedSkills}
      target={stableTarget}
      offline={offline}
      frameless={frameless}
      hideInheritanceToggles
      onUpdated={(next) => setData((prev) => (prev ? { ...prev, defaults: next } : prev))}
      onSkillsChanged={() => load(true)}
    />
  ) : null
  const modelsNode = data ? (
    <PelagoModelRegistryHubTab
      target={stableTarget}
      folder={data.folder}
      offline={offline}
      refreshSignal={refreshTick}
    />
  ) : null

  return (
    <div data-pelago-shared-brain={frameless ? 'frameless' : 'inline'} className="space-y-4">
      <PelagoSharedBrainTopBarActions
        enabled={frameless}
        showAddMemory={Boolean(data) && currentTab !== 'models' && currentTab !== 'vault'}
        loading={loading}
        offline={offline}
        onAddMemory={focusAddMemory}
        onRefresh={handleRefresh}
      />
      {!frameless ? (
        <PelagoSharedBrainInlineTabs
          currentTab={currentTab}
          hasDepartments={Boolean(departmentMemoriesSlot)}
          hostPicker={hostPicker}
          loading={loading}
          offline={offline}
          onSelectTab={selectTab}
          onRefresh={handleRefresh}
        />
      ) : null}
      {statusFallback}
      {data ? (
        <div role="tabpanel">
          {currentTab === 'models' ? (
            modelsNode
          ) : (
            <div className="grid grid-cols-1 gap-4 @[58rem]/team-pane:grid-cols-[minmax(0,1fr)_18.5rem] @[58rem]/team-pane:items-start">
              <div className="min-w-0">
                {currentTab === 'memory' ? (
                  memoryNode
                ) : currentTab === 'instructions' ? (
                  soulEditor
                ) : currentTab === 'departments' ? (
                  (departmentMemoriesSlot ?? null)
                ) : currentTab === 'vault' ? (
                  <PelagoCredentialVaultTab
                    key={targetKey}
                    bots={bots}
                    target={stableTarget}
                    offline={offline}
                    refreshSignal={refreshTick}
                  />
                ) : (
                  <div className="rounded-xl border border-border bg-card p-4 shadow-xs">
                    {defaultsNode}
                  </div>
                )}
              </div>
              <PelagoSharedBrainSideRail
                hostId={hostId ? (normalizeExecutionHostId(hostId) ?? undefined) : undefined}
                target={stableTarget}
                bots={bots}
                defaults={data.defaults}
                sharedSkillCount={data.sharedSkills.length}
                factCount={factCount}
                topicCount={data.topics.length}
                offline={offline}
                refreshSeq={refreshTick}
                onDefaultsUpdated={(next) =>
                  setData((prev) => (prev ? { ...prev, defaults: next } : prev))
                }
                onOpenModels={() => selectTab('models')}
              />
            </div>
          )}
        </div>
      ) : null}
    </div>
  )
}

// 4th tab inside Shared Bot Hub: user-configurable Model Classification Registry & Company Routing Policy.
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { PelagoModelRoutingRoiStrip } from '@/components/pelago-org/PelagoModelRoutingRoiStrip'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { ownBotHost } from '@/lib/bot-hosts'
import { onBotsChanged } from '@/lib/bots-changed-window-event'
import { runWithFinally } from '@/lib/run-with-finally'
import { getRuntimeTargetHostId } from '@/runtime/rpc/targets/runtime-client-target'
import type {
  PelagoModelCatalogEntry,
  PelagoModelClassificationOverride,
  PelagoModelPolicy
} from '../../../../../../shared/ztc-bots/pelago-model-registry-schema'
import {
  autoRecommendPelagoModels,
  deletePelagoModelOverride,
  fetchPelagoModelCatalog,
  importPelagoModelOverrides,
  parsePelagoModelImportJson,
  resetPelagoModelOverrides,
  savePelagoModelPolicy,
  setPelagoModelOverride,
  type PelagoModelCatalogSnapshot
} from './pelago-model-registry-client'
import {
  MAX_MODEL_REGISTRY_IMPORT_BYTES,
  exportModelOverridesJson,
  hasConfiguredPolicyChains,
  isLegacyModelRegistryHostError
} from './pelago-model-registry-helpers'
import type { ModelRowPatch } from './PelagoModelCatalogRow'
import { PelagoModelCatalogTable } from './PelagoModelCatalogTable'
import {
  PelagoModelCustomRuleDialog,
  type CustomModelRuleInput
} from './PelagoModelCustomRuleDialog'
import { PelagoModelFabricSection } from './PelagoModelFabricSection'
import {
  PelagoModelImportConfirmDialog,
  PelagoModelPolicyDefaultsBar,
  PelagoModelResetConfirmDialog
} from './PelagoModelRegistryDialogs'
import { PelagoModelTierSlotsSection } from './PelagoModelTierSlotsSection'
import type { ZtcSharedRuntimeTarget } from './ztc-shared-bot-client'

type PendingImport = {
  overrides: PelagoModelClassificationOverride[]
  policy?: PelagoModelPolicy
}

export function PelagoModelRegistryHubTab({
  target,
  folder,
  offline,
  refreshSignal = 0
}: {
  target?: ZtcSharedRuntimeTarget
  folder?: string
  offline?: boolean
  refreshSignal?: number
}): React.JSX.Element | null {
  const t = useTranslate()
  const [snapshot, setSnapshot] = useState<PelagoModelCatalogSnapshot | null>(null)
  const [loading, setLoading] = useState(true)
  const [busyCount, setBusyCount] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const [customOpen, setCustomOpen] = useState(false)
  const [resetOpen, setResetOpen] = useState(false)
  const [pendingImport, setPendingImport] = useState<PendingImport | null>(null)
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const mountedRef = useRef(true)
  const loadSeqRef = useRef(0)
  const policyRef = useRef<PelagoModelPolicy>({})
  const policyQueueRef = useRef<Promise<void>>(Promise.resolve())
  const tRef = useRef(t)
  useEffect(() => { tRef.current = t }, [t])
  const busy = busyCount > 0
  const readOnly = busy || Boolean(offline)
  useEffect(() => {
    mountedRef.current = true
    return () => { mountedRef.current = false }
  }, [])

  const load = useCallback(
    async (refresh = false) => {
      const seq = ++loadSeqRef.current
      if (mountedRef.current) {
        setLoading(true)
        setError(null)
      }
      await runWithFinally(
        async () => {
          try {
            const data = await fetchPelagoModelCatalog({ includeExcluded: true, refresh }, target)
            if (mountedRef.current && loadSeqRef.current === seq) {
              setSnapshot(data)
              policyRef.current = data.companyPolicy ?? {}
            }
          } catch (err: unknown) {
            if (mountedRef.current && loadSeqRef.current === seq) {
              setError(
                isLegacyModelRegistryHostError(err)
                  ? tRef.current(
                      'ztc.modelRegistry.upgradeRequired',
                      'This remote host needs Pelago v0.0.4 or newer to manage model tiers and routing.'
                    )
                  : err instanceof Error
                    ? err.message
                    : tRef.current('ztc.modelRegistry.loadFailed', 'Failed to load model registry')
              )
            }
          }
        },
        () => {
          if (mountedRef.current && loadSeqRef.current === seq) {
            setLoading(false)
          }
        }
      )
    },
    [target]
  )

  useEffect(() => {
    loadSeqRef.current += 1
    setSnapshot(null)
    setError(null)
    policyRef.current = {}
    void load(false)
  }, [load])

  useEffect(() => {
    if (refreshSignal > 0) { void load(false) }
  }, [refreshSignal, load])

  const effectiveHostId = getRuntimeTargetHostId(target ?? ownBotHost().target)
  useEffect(() => {
    if (offline) { return }
    return onBotsChanged(() => void load(false), effectiveHostId, { kinds: ['settings'] })
  }, [effectiveHostId, load, offline])

  const policy: PelagoModelPolicy = snapshot?.companyPolicy ?? {}
  const globRules = useMemo(
    () => (snapshot?.overrides ?? []).filter((o) => o.matchKind === 'glob'),
    [snapshot?.overrides]
  )

  const withBusy = useCallback(async (fn: () => Promise<void>): Promise<boolean> => {
    if (mountedRef.current) {
      setBusyCount((c) => c + 1)
    }
    let ok = false
    await runWithFinally(
      async () => {
        try {
          await fn()
          ok = true
        } catch (err: unknown) {
          toast.error(
            err instanceof Error
              ? err.message
              : tRef.current('ztc.modelRegistry.saveFailed', 'Could not update model registry')
          )
        }
      },
      () => {
        if (mountedRef.current) {
          setBusyCount((c) => Math.max(0, c - 1))
        }
      }
    )
    return ok
  }, [])

  const updateCompanyPolicy = (patch: Partial<PelagoModelPolicy>): void => {
    if (offline) {
      return
    }
    policyQueueRef.current = policyQueueRef.current
      .catch(() => undefined)
      .then(async () => {
        await withBusy(async () => {
          const next: PelagoModelPolicy = { ...policyRef.current, ...patch }
          const res = await savePelagoModelPolicy({ scope: 'company', policy: next }, target)
          const saved = res.policy ?? next
          policyRef.current = saved
          if (mountedRef.current) {
            setSnapshot((prev) => (prev ? { ...prev, companyPolicy: saved } : prev))
            toast.success(tRef.current('ztc.modelRegistry.policySaved', 'Company routing policy saved'))
          }
        })
      })
  }

  const handlePatchRow = useCallback(
    (entry: PelagoModelCatalogEntry, patch: ModelRowPatch): void => {
      if (offline) {
        return
      }
      void withBusy(async () => {
        await setPelagoModelOverride({ pattern: entry.key, matchKind: 'exact', ...patch }, target)
        await load(false)
      })
    },
    [load, offline, target, withBusy]
  )

  const handleResetPattern = useCallback(
    (pattern: string): void => {
      if (offline) {
        return
      }
      void withBusy(async () => {
        await deletePelagoModelOverride(pattern, target)
        await load(false)
        toast.success(tRef.current('ztc.modelRegistry.ruleRemoved', 'Override removed'))
      })
    },
    [load, offline, target, withBusy]
  )

  const handleAddCustomRule = (rule: CustomModelRuleInput): Promise<boolean> =>
    withBusy(async () => {
      await setPelagoModelOverride(rule, target)
      await load(false)
      toast.success(t('ztc.modelRegistry.ruleSaved', 'Model rule saved'))
    })

  const handleAutoRecommend = (): void => {
    void withBusy(async () => {
      await autoRecommendPelagoModels(true, target)
      await load(false)
      toast.success(
        t('ztc.modelRegistry.recommendedApplied', 'Recommended primary & fallback chains applied')
      )
    })
  }

  const handleFileChange = (event: React.ChangeEvent<HTMLInputElement>): void => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) {
      return
    }
    if (file.size > MAX_MODEL_REGISTRY_IMPORT_BYTES) {
      toast.error(t('ztc.modelRegistry.fileTooLarge', 'Import file must be 2 MB or smaller.'))
      return
    }
    const invalidMsg = t(
      'ztc.modelRegistry.invalidImport',
      'Invalid JSON. File must contain an "overrides" array.'
    )
    void file
      .text()
      .then((text) => {
        const result = parsePelagoModelImportJson(text, invalidMsg)
        if (mountedRef.current) {
          setPendingImport(result)
        }
      })
      .catch((err: unknown) => toast.error(err instanceof Error ? err.message : invalidMsg))
  }

  const runImport = (mode: 'merge' | 'replace'): void => {
    const payload = pendingImport
    if (!payload) {
      return
    }
    void withBusy(async () => {
      await importPelagoModelOverrides({ mode, ...payload }, target)
      setPendingImport(null)
      await load(false)
      toast.success(
        mode === 'replace'
          ? t('ztc.modelRegistry.importedReplace', 'Model overrides imported (replaced)')
          : t('ztc.modelRegistry.imported', 'Model overrides imported (merged)')
      )
    })
  }

  const confirmResetAll = (): void => {
    void withBusy(async () => {
      await resetPelagoModelOverrides(target)
      if (hasConfiguredPolicyChains(policyRef.current)) {
        const { tierChains: _t, specialtyChains: _s, ...restPolicy } = policyRef.current
        const res = await savePelagoModelPolicy({ scope: 'company', policy: restPolicy }, target)
        policyRef.current = res.policy ?? restPolicy
      }
      setResetOpen(false)
      await load(false)
      toast.success(
        t('ztc.modelRegistry.resetDone', 'All model overrides reset to built-in defaults')
      )
    })
  }

  if (loading && !snapshot) {
    return (
      <div className="flex items-center gap-2 rounded-xl border border-border bg-card px-4 py-8 text-xs text-muted-foreground pelago-surface-card">
        <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden />
        {t('ztc.modelRegistry.loading', 'Loading model catalog…')}
      </div>
    )
  }
  if (error && !snapshot) {
    return (
      <div
        role="alert"
        className="flex items-center justify-between gap-3 rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-xs text-[color-mix(in_srgb,var(--destructive)_82%,var(--foreground))]"
      >
        <span>{error}</span>
        <Button type="button" size="xs" variant="outline" onClick={() => void load(false)}>
          {t('ztc.shared.retry', 'Retry')}
        </Button>
      </div>
    )
  }
  if (!snapshot) {
    return null
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4">
      <input
        ref={fileInputRef}
        type="file"
        accept="application/json,.json"
        className="hidden"
        onChange={handleFileChange}
      />
      <PelagoModelFabricSection
        target={target}
        offline={offline}
        refreshSignal={refreshSignal}
        onChanged={() => void load(true)}
      />
      <PelagoModelRoutingRoiStrip
        target={target ?? ownBotHost().target}
        companyPolicy={policy}
        offline={offline}
        refreshSignal={refreshSignal}
      />
      <PelagoModelPolicyDefaultsBar
        policy={policy}
        readOnly={readOnly}
        onUpdate={updateCompanyPolicy}
      />
      <PelagoModelTierSlotsSection
        entries={snapshot.entries}
        tierHealthSummary={snapshot.tierHealthSummary}
        policy={policy}
        busy={readOnly}
        hasOverrides={snapshot.overrides.length > 0 || hasConfiguredPolicyChains(policy)}
        onUpdatePolicy={updateCompanyPolicy}
        onAutoRecommend={handleAutoRecommend}
        onExportJson={() => exportModelOverridesJson(snapshot)}
        onImportJson={() => fileInputRef.current?.click()}
        onRequestResetAll={() => setResetOpen(true)}
      />
      <PelagoModelCatalogTable
        entries={snapshot.entries}
        globRules={globRules}
        newDiscoveryCount={snapshot.newDiscoveryCount}
        folder={folder}
        loading={loading}
        busy={busy}
        offline={offline}
        onPatchRow={handlePatchRow}
        onResetPattern={handleResetPattern}
        onRefresh={() => void load(true)}
        onOpenAddCustom={() => setCustomOpen(true)}
      />
      <PelagoModelCustomRuleDialog
        open={customOpen}
        busy={busy}
        onOpenChange={setCustomOpen}
        onSubmit={handleAddCustomRule}
      />
      <PelagoModelImportConfirmDialog
        open={pendingImport !== null}
        ruleCount={pendingImport?.overrides.length ?? 0}
        busy={busy}
        onClose={() => setPendingImport(null)}
        onConfirm={runImport}
      />
      <PelagoModelResetConfirmDialog
        open={resetOpen}
        busy={busy}
        onOpenChange={setResetOpen}
        onConfirm={confirmResetAll}
      />
    </div>
  )
}

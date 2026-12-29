// Action hooks (toggle, probe connectivity, sync models) for PelagoModelFabricSection.
import { useState } from 'react'
import { toast } from 'sonner'
import type { Translate } from '@/i18n/use-translate'
import { runWithFinally } from '@/lib/run-with-finally'
import type { ModelFabricProvider } from '../../../../../../shared/model-fabric/model-fabric-schemas'
import { describeModelFabricCheck, toastModelFabricCheck } from './pelago-model-fabric-check'
import {
  probeModelFabricEndpoint,
  syncModelFabricModels,
  upsertModelFabricProvider
} from './pelago-model-fabric-client'
import type { ZtcSharedRuntimeTarget } from './ztc-shared-bot-client'

export type ProviderProbeStatus = { ok: boolean; latencyMs?: number }

function mutateIdSet(
  setter: React.Dispatch<React.SetStateAction<ReadonlySet<string>>>,
  id: string,
  active: boolean
): void {
  setter((prev) => {
    const next = new Set(prev)
    if (active) {
      next.add(id)
    } else {
      next.delete(id)
    }
    return next
  })
}

export function useModelFabricRowActions(args: {
  target?: ZtcSharedRuntimeTarget
  targetKey: string
  mountedRef: React.RefObject<boolean>
  targetKeyRef: React.RefObject<string>
  onUpsertLocal: (next: ModelFabricProvider, expectedTarget: string) => void
  t: Translate
}) {
  const { target, targetKey, mountedRef, targetKeyRef, onUpsertLocal, t } = args
  const [syncingIds, setSyncingIds] = useState<ReadonlySet<string>>(() => new Set())
  const [probingIds, setProbingIds] = useState<ReadonlySet<string>>(() => new Set())
  const [togglingIds, setTogglingIds] = useState<ReadonlySet<string>>(() => new Set())
  const [probeResults, setProbeResults] = useState<Record<string, ProviderProbeStatus>>({})

  const clearProbeStatus = (providerId: string) => {
    setProbeResults((prev) => {
      if (!(providerId in prev)) {
        return prev
      }
      const next = { ...prev }
      delete next[providerId]
      return next
    })
  }

  const handleToggleEnabled = (provider: ModelFabricProvider, enabled: boolean) => {
    const opTarget = targetKey
    mutateIdSet(setTogglingIds, provider.id, true)
    void runWithFinally(
      async () => {
        try {
          const res = await upsertModelFabricProvider(
            {
              id: provider.id,
              label: provider.label,
              presetId: provider.presetId,
              protocol: provider.protocol,
              baseUrl: provider.baseUrl,
              authHeaderMode: provider.authHeaderMode,
              enabled
            },
            target
          )
          onUpsertLocal(res.provider, opTarget)
        } catch (err: unknown) {
          if (mountedRef.current && targetKeyRef.current === opTarget) {
            toast.error(
              err instanceof Error
                ? err.message
                : t('pelago.modelFabric.toggleFailed', 'Could not switch AI service status.')
            )
          }
        }
      },
      () => {
        if (mountedRef.current && targetKeyRef.current === opTarget) {
          mutateIdSet(setTogglingIds, provider.id, false)
        }
      }
    )
  }

  const handleQuickProbe = (provider: ModelFabricProvider) => {
    const opTarget = targetKey
    mutateIdSet(setProbingIds, provider.id, true)
    void runWithFinally(
      async () => {
        try {
          const res = await probeModelFabricEndpoint({ providerId: provider.id }, target)
          if (!mountedRef.current || targetKeyRef.current !== opTarget) {
            return
          }
          setProbeResults((prev) => ({
            ...prev,
            [provider.id]: { ok: res.ok, latencyMs: res.latencyMs }
          }))
          const check = describeModelFabricCheck(t, provider, res)
          if (check.issue === null) {
            toast.success(
              t(
                'pelago.modelFabric.probe.okToast',
                '{{label}} reachable ({{ms}}ms · {{count}} models).',
                {
                  label: provider.label,
                  ms: Math.max(1, Math.round(res.latencyMs)),
                  count: res.discoveredModels.length
                }
              )
            )
          } else {
            toastModelFabricCheck(check)
          }
        } catch (err: unknown) {
          if (mountedRef.current && targetKeyRef.current === opTarget) {
            setProbeResults((prev) => ({ ...prev, [provider.id]: { ok: false } }))
            toast.error(
              err instanceof Error
                ? err.message
                : t('pelago.modelFabric.probe.failToast', 'Connectivity test failed.')
            )
          }
        }
      },
      () => {
        if (mountedRef.current && targetKeyRef.current === opTarget) {
          mutateIdSet(setProbingIds, provider.id, false)
        }
      }
    )
  }

  const handleQuickSync = (provider: ModelFabricProvider) => {
    const opTarget = targetKey
    mutateIdSet(setSyncingIds, provider.id, true)
    void runWithFinally(
      async () => {
        try {
          const res = await syncModelFabricModels(provider.id, target)
          if (!mountedRef.current || targetKeyRef.current !== opTarget) {
            return
          }
          if (res.probe.ok) {
            setProbeResults((prev) => ({
              ...prev,
              [provider.id]: { ok: true, latencyMs: res.probe.latencyMs }
            }))
            onUpsertLocal(res.provider, opTarget)
          }
          const check = describeModelFabricCheck(t, res.probe.ok ? res.provider : provider, res.probe)
          if (check.issue === null) {
            toast.success(
              t('pelago.modelFabric.sheet.syncOk', 'The model list is up to date: {{count}} models.', {
                count: res.probe.discoveredModels.length
              })
            )
          } else {
            toastModelFabricCheck(check)
          }
        } catch (err: unknown) {
          if (mountedRef.current && targetKeyRef.current === opTarget) {
            toast.error(
              err instanceof Error
                ? err.message
                : t('pelago.modelFabric.sheet.syncFail', 'Could not update the model list.')
            )
          }
        }
      },
      () => {
        if (mountedRef.current && targetKeyRef.current === opTarget) {
          mutateIdSet(setSyncingIds, provider.id, false)
        }
      }
    )
  }

  return {
    syncingIds,
    probingIds,
    togglingIds,
    probeResults,
    clearProbeStatus,
    handleToggleEnabled,
    handleQuickProbe,
    handleQuickSync
  }
}

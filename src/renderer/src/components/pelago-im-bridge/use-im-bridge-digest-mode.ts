// Host-isolated operating digest mode hook for Pelago IM Bridge settings cards (synced with _shared/defaults.json).
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { useTranslate } from '@/i18n/use-translate'
import { runWithFinally } from '@/lib/run-with-finally'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import type { PelagoOperatingDigestMode } from '../../../../shared/ztc-bots/ztc-shared-defaults-schema'
import { savePelagoGovernanceSettings } from '../pelago-org/pelago-org-client'

type RuntimeClientTarget = Parameters<typeof callRuntimeRpc>[0]

function targetKeyOf(target: RuntimeClientTarget): string {
  return target.kind === 'environment' ? `env:${target.environmentId}` : 'local'
}

export function useImBridgeDigestMode(target: RuntimeClientTarget, offline: boolean): {
  digestMode: PelagoOperatingDigestMode
  savingDigestMode: boolean
  refreshDigestMode: () => Promise<void>
  handleDigestModeChange: (mode: PelagoOperatingDigestMode) => void
} {
  const t = useTranslate()
  const key = targetKeyOf(target)
  const [modeByTarget, setModeByTarget] = useState<Readonly<Record<string, PelagoOperatingDigestMode>>>(
    {}
  )
  const [savingTargets, setSavingTargets] = useState<readonly string[]>([])
  const mountedRef = useRef(true)
  const activeKeyRef = useRef(key)
  const seqRef = useRef(0)
  const savingRef = useRef(new Set<string>())

  useLayoutEffect(() => {
    activeKeyRef.current = key
  }, [key])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const digestMode: PelagoOperatingDigestMode = modeByTarget[key] ?? 'ai'
  const savingDigestMode = savingTargets.includes(key)

  const refreshDigestMode = useCallback(async () => {
    const reqKey = targetKeyOf(target)
    if (offline || savingRef.current.has(reqKey)) {
      return
    }
    const seq = ++seqRef.current
    const res = await callRuntimeRpc<{
      defaults?: { operatingDigestMode?: PelagoOperatingDigestMode }
    }>(target, 'bots.shared.get', {}).catch(() => null)
    if (
      !mountedRef.current ||
      seq !== seqRef.current ||
      activeKeyRef.current !== reqKey ||
      savingRef.current.has(reqKey)
    ) {
      return
    }
    if (res?.defaults?.operatingDigestMode) {
      setModeByTarget((prev) => ({ ...prev, [reqKey]: res.defaults!.operatingDigestMode! }))
    }
  }, [offline, target])

  const handleDigestModeChange = (mode: PelagoOperatingDigestMode) => {
    const reqKey = key
    if (savingRef.current.has(reqKey) || offline || mode === digestMode) {
      return
    }
    const prevMode = digestMode
    seqRef.current += 1
    savingRef.current.add(reqKey)
    setSavingTargets((prev) => (prev.includes(reqKey) ? prev : [...prev, reqKey]))
    setModeByTarget((prev) => ({ ...prev, [reqKey]: mode }))
    void runWithFinally(
      async () => {
        try {
          await savePelagoGovernanceSettings({ operatingDigestMode: mode }, target)
          if (mountedRef.current && activeKeyRef.current === reqKey) {
            toast.success(
              mode === 'ai'
                ? t('pelago.digest.modeSwitchedAi', 'Briefings on the desktop, Feishu and Telegram now have a summary by AI.')
                : t('pelago.digest.modeSwitchedZero', 'Briefings on the desktop, Feishu and Telegram now show counts only, without AI.')
            )
          }
        } catch (err) {
          if (mountedRef.current) {
            setModeByTarget((prev) => ({ ...prev, [reqKey]: prevMode }))
            if (activeKeyRef.current === reqKey) {
              toast.error(err instanceof Error ? err.message : t('pelago.digest.modeSaveFailed', 'Could not save how briefings are written.'))
            }
          }
        }
      },
      () => {
        savingRef.current.delete(reqKey)
        if (mountedRef.current) {
          setSavingTargets((prev) => prev.filter((id) => id !== reqKey))
        }
      }
    )
  }

  return { digestMode, savingDigestMode, refreshDigestMode, handleDigestModeChange }
}

// Manages runtime-target skill discovery, generation guards, and live change-event refreshes.
import { useCallback, useEffect, useRef, useState } from 'react'
import { INSTALLED_AGENT_SKILLS_CHANGED_EVENT } from '@/hooks/skills/discovery/installed-agent-skills-change-event'
import { useMountedRef } from '@/hooks/useMountedRef'
import { readIpcErrorDetail } from '@/runtime/errors/ipc-error'
import { discoverSkillsForRuntimeTarget } from '@/runtime/skills/configuration/runtime-skills-client'
import type { RuntimeClientTarget } from '../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import type {
  DiscoveredSkill,
  SkillDiscoveryResult
} from '../../../../shared/skills/discovery/skills'

type SkillScanState = {
  runtimeTarget: RuntimeClientTarget
  result: SkillDiscoveryResult | null
  error: { detail?: string } | null
}

export function useSkillsPageScan({
  runtimeTarget,
  onDiscovered
}: {
  runtimeTarget: RuntimeClientTarget | null
  onDiscovered: (skills: readonly DiscoveredSkill[], local: boolean) => void
}): {
  result: SkillDiscoveryResult | null
  loading: boolean
  scanError: { detail?: string } | null
  loadSkills: (refresh?: boolean) => Promise<void>
} {
  const [scanState, setScanState] = useState<SkillScanState | null>(null)
  const [loading, setLoading] = useState(true)
  const mountedRef = useMountedRef()
  const scanGenerationRef = useRef(0)
  const onDiscoveredRef = useRef(onDiscovered)
  useEffect(() => {
    onDiscoveredRef.current = onDiscovered
  }, [onDiscovered])

  const loadSkills = useCallback(
    async (refresh = false): Promise<void> => {
      setLoading(true)
      // Guard generations because a cold local scan can resolve after a newer remote scan.
      const scanGeneration = ++scanGenerationRef.current
      const isCurrentScan = (): boolean =>
        mountedRef.current && scanGeneration === scanGenerationRef.current
      if (!runtimeTarget) {
        // Wait for the owner instead of substituting client-local skills for an unresolved remote target.
        return
      }
      try {
        const nextResult = await discoverSkillsForRuntimeTarget(
          runtimeTarget,
          refresh ? { refresh: true } : undefined
        )
        const local = runtimeTarget.kind === 'local'
        if (isCurrentScan()) {
          setScanState({ runtimeTarget, result: nextResult, error: null })
          onDiscoveredRef.current(nextResult.skills, local)
        }
      } catch (error) {
        console.error('Failed to discover skills:', error)
        if (isCurrentScan()) {
          // Persist scan errors with retry because toasts disappear before the user can act.
          setScanState((current) => ({
            runtimeTarget,
            result: current?.runtimeTarget === runtimeTarget ? current.result : null,
            error: { detail: readIpcErrorDetail(error) }
          }))
        }
      } finally {
        if (isCurrentScan()) {
          setLoading(false)
        }
      }
    },
    [mountedRef, runtimeTarget]
  )

  useEffect(() => {
    void loadSkills()
  }, [loadSkills])

  useEffect(() => {
    const refresh = (): void => void loadSkills()
    window.addEventListener(INSTALLED_AGENT_SKILLS_CHANGED_EVENT, refresh)
    return () => window.removeEventListener(INSTALLED_AGENT_SKILLS_CHANGED_EVENT, refresh)
  }, [loadSkills])

  // Target identity changes on host switches and same-ID re-pairs.
  const currentScan = scanState?.runtimeTarget === runtimeTarget ? scanState : null
  return {
    result: currentScan?.result ?? null,
    loading,
    scanError: currentScan?.error ?? null,
    loadSkills
  }
}

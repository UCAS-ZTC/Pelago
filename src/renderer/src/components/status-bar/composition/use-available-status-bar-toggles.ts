import { isWebClientLocation } from '../../../app-shell/platform/web-client-location'
import { useAppStore } from '../../../store/index'
import type { TuiAgent } from '../../../../../shared/agent-launch/catalog/tui-agent'
import { isRuntimeHostContactRevoked } from '../../../../../shared/remote-runtime/host-status/runtime-host-status'
import type { StatusBarItem } from '../../../../../shared/ui-chrome/ui-chrome-types'
import { isStatusBarItemAvailable, isZcodeStatusBarItemAvailable } from './status-bar-agent-gating'

const EMPTY_EXTERNAL_AGENTS: readonly TuiAgent[] = []

/** Keep CLI toggles visible until detection proves their agent missing; remote hosts have their own PATH. */
export function useAvailableStatusBarToggles<T extends { id: StatusBarItem }>(
  toggles: readonly T[]
): T[] {
  const detectedAgentIds = useAppStore((s) => s.detectedAgentIds)
  const rawEnabledExternalAgents = useAppStore((s) => s.settings?.pelagoEnabledExternalAgents)
  const enabledExternalAgents = rawEnabledExternalAgents ?? EMPTY_EXTERNAL_AGENTS
  const zcodePlanApiKeyConfigured = useAppStore((s) => s.rateLimits.zcodePlanApiKeyConfigured)
  const webClient = isWebClientLocation()
  const hasRemoteEnvironments = useAppStore(
    (s) =>
      !webClient &&
      (s.runtimeEnvironments ?? []).some(
        (env) => !isRuntimeHostContactRevoked(s.runtimeStatusByEnvironmentId?.get(env.id))
      )
  )
  const effectiveDetectedAgentIds = hasRemoteEnvironments ? null : detectedAgentIds
  return toggles.filter((t) =>
    t.id === 'zcode'
      ? isZcodeStatusBarItemAvailable(
          effectiveDetectedAgentIds,
          zcodePlanApiKeyConfigured,
          enabledExternalAgents
        )
      : isStatusBarItemAvailable(t.id, effectiveDetectedAgentIds, enabledExternalAgents)
  )
}

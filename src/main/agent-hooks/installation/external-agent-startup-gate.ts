// Gates startup background hooks, Codex backfill, and external MCP file sync by Pelago's external-agent opt-in policy.
import { isAgentStatusHooksEnabledForAgent } from '../../../shared/agent-hook-listener/configuration/agent-status-hooks-setting'
import { isExternalAgentVisibleInPelago } from '../../../shared/agent-launch/catalog/pelago-external-agent-policy'
import type { GlobalSettings } from '../../../shared/settings/global-settings-types'
import { setExternalAutomationManagerPolicyReader } from '../../automations/external-managers/external-manager-discovery'
import { startCodexHooks } from '../../codex/hooks/reconciliation/codex-hook-reconcile'
import { hydrateAgentCliShellPath } from './local-agent-cli-presence'

export type ExternalAgentStartupGateDeps = {
  getSettings: () => GlobalSettings
  onSettingsChanged: (listener: (updates: Partial<GlobalSettings>) => void) => () => void
  isPackaged: boolean
  providerMaintenanceReady: Promise<void>
  resolveCodexLaunchHome: () => string | null
  registerCleanup: (cleanup: () => void) => void
}

function isExternalAgentPolicyUpdate(updates: Partial<GlobalSettings>): boolean {
  return 'pelagoEnabledExternalAgents' in updates || 'disabledTuiAgents' in updates
}

export function startGatedDesktopExternalAgentServices(deps: ExternalAgentStartupGateDeps): void {
  setExternalAutomationManagerPolicyReader(deps.getSettings)
  deps.registerCleanup(() => setExternalAutomationManagerPolicyReader(null))
  let codexStarted = false
  const startCodexOnce = (): void => {
    if (codexStarted || !isExternalAgentVisibleInPelago('codex', deps.getSettings())) {
      return
    }
    codexStarted = true
    void deps.providerMaintenanceReady.then(async () => {
      if (!isExternalAgentVisibleInPelago('codex', deps.getSettings())) {
        return
      }
      const [{ startCodexStateDbBackfillRecoveryInBackground }, { getOrcaManagedCodexHomePath }] =
        await Promise.all([
          import('../../codex/history/index/codex-state-db-backfill-recovery'),
          import('../../codex/configuration/homes/codex-home-paths')
        ])
      startCodexStateDbBackfillRecoveryInBackground(getOrcaManagedCodexHomePath())
    })
    startCodexHooks({
      startAfter: deps.providerMaintenanceReady,
      pathReady: deps.isPackaged ? hydrateAgentCliShellPath() : Promise.resolve(),
      isEnabled: () => isAgentStatusHooksEnabledForAgent(deps.getSettings(), 'codex'),
      resolveLaunchHome: deps.resolveCodexLaunchHome
    })
  }
  startCodexOnce()
  deps.registerCleanup(
    deps.onSettingsChanged((updates) => {
      if (isExternalAgentPolicyUpdate(updates)) {
        startCodexOnce()
      }
    })
  )
  // Grok's, Cursor's and Droid's own MCP files follow the host list only when opted in.
  void deps.providerMaintenanceReady.then(async () => {
    const { startMcpAgentFileSync } = await import('../../mcp-servers/agent-files/mcp-agent-file-sync')
    deps.registerCleanup(
      startMcpAgentFileSync({
        isAgentEnabled: (agent) => isExternalAgentVisibleInPelago(agent, deps.getSettings()),
        onPolicyChanged: (listener) =>
          deps.onSettingsChanged((updates) => {
            if (isExternalAgentPolicyUpdate(updates)) {
              listener()
            }
          })
      })
    )
  })
}

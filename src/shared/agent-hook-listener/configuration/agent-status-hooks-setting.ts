import type { GlobalSettings } from '../../settings/global-settings-types'
import type { TuiAgent } from '../../agent-launch/catalog/tui-agent'
import { isExternalAgentVisibleInPelago } from '../../agent-launch/catalog/pelago-external-agent-policy'

export type AgentStatusHooksSettings =
  | Partial<
      Pick<
        GlobalSettings,
        'agentStatusHooksEnabled' | 'disabledTuiAgents' | 'pelagoEnabledExternalAgents'
      >
    >
  | null
  | undefined

// Why shared: the CLI compiles shared/ itself, so its per-launch Codex preflight needs no out/main entry.
export function isAgentStatusHooksEnabled(
  settings: Partial<Pick<GlobalSettings, 'agentStatusHooksEnabled'>> | null | undefined
): boolean {
  return settings?.agentStatusHooksEnabled !== false
}

// Why: turning an agent off (or not opting into an external CLI) skips its hooks so startup never mutates global configs.
export function isAgentStatusHooksEnabledForAgent(
  settings: AgentStatusHooksSettings,
  agent: TuiAgent
): boolean {
  return isAgentStatusHooksEnabled(settings) && isExternalAgentVisibleInPelago(agent, settings)
}

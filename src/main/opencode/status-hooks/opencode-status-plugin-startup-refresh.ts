import { isAgentStatusHooksEnabledForAgent } from '../../../shared/agent-hook-listener/configuration/agent-status-hooks-setting'
import { isExternalAgentVisibleInPelago } from '../../../shared/agent-launch/catalog/pelago-external-agent-policy'
import type { ManagedHookDetectionSettings } from '../../agent-hooks/installation/managed-hook-detection-commands'
import { openCode2HookService, openCodeHookService } from './hook-service'

// Refresh running OpenCode 2 services on upgrade without waiting for a pane to rewrite the plugin.
export function refreshInstalledOpenCodeStatusPlugins(
  settings: ManagedHookDetectionSettings
): void {
  if (
    isExternalAgentVisibleInPelago('opencode', settings) &&
    isAgentStatusHooksEnabledForAgent(settings, 'opencode')
  ) {
    openCodeHookService.refreshInstalledPlugins()
  }
  if (
    isExternalAgentVisibleInPelago('opencode2', settings) &&
    isAgentStatusHooksEnabledForAgent(settings, 'opencode2')
  ) {
    openCode2HookService.refreshInstalledPlugins()
  }
}

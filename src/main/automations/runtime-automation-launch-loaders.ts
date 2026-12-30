// Lazy launch loaders and TUI agent command resolution for RuntimeAutomationService.
import {
  getTuiAgentDetectCommands,
  isTuiAgent,
  TUI_AGENT_CONFIG
} from '../../shared/agent-launch/catalog/tui-agent-config'
import type { launchAutomationChatAgent } from './launch/automation-chat-agent-launch'
import type { launchAutomationTerminalAgent } from './launch/automation-terminal-launch'
import type { automationRunSetupSkip } from './launch/automation-run-setup-skip'

export type ChatLaunchDeps = {
  launchAutomationChatAgent: typeof launchAutomationChatAgent
  automationRunSetupSkip: typeof automationRunSetupSkip
}

export type TerminalLaunchDeps = {
  launchAutomationTerminalAgent: typeof launchAutomationTerminalAgent
  automationRunSetupSkip: typeof automationRunSetupSkip
}

export function createRuntimeAutomationLaunchLoaders(): {
  getChatLaunchDeps: () => ChatLaunchDeps | null
  loadChatLaunchDeps: () => Promise<ChatLaunchDeps>
  getTerminalLaunchDeps: () => TerminalLaunchDeps | null
  loadTerminalLaunchDeps: () => Promise<TerminalLaunchDeps>
} {
  let chatLaunchDeps: ChatLaunchDeps | null = null
  let terminalLaunchDeps: TerminalLaunchDeps | null = null
  const loadChatLaunchDeps = async (): Promise<ChatLaunchDeps> => {
    if (chatLaunchDeps) {
      return chatLaunchDeps
    }
    const [{ launchAutomationChatAgent: launch }, { automationRunSetupSkip: setupSkip }] =
      await Promise.all([
        import('./launch/automation-chat-agent-launch'),
        import('./launch/automation-run-setup-skip')
      ])
    chatLaunchDeps = { launchAutomationChatAgent: launch, automationRunSetupSkip: setupSkip }
    return chatLaunchDeps
  }
  const loadTerminalLaunchDeps = async (): Promise<TerminalLaunchDeps> => {
    if (terminalLaunchDeps) {
      return terminalLaunchDeps
    }
    const [{ launchAutomationTerminalAgent: launch }, { automationRunSetupSkip: setupSkip }] =
      await Promise.all([
        import('./launch/automation-terminal-launch'),
        import('./launch/automation-run-setup-skip')
      ])
    terminalLaunchDeps = {
      launchAutomationTerminalAgent: launch,
      automationRunSetupSkip: setupSkip
    }
    return terminalLaunchDeps
  }
  return {
    getChatLaunchDeps: () => chatLaunchDeps,
    loadChatLaunchDeps,
    getTerminalLaunchDeps: () => terminalLaunchDeps,
    loadTerminalLaunchDeps
  }
}

export function automationAgentCommands(agentId: string | undefined): string[] {
  if (!agentId || !isTuiAgent(agentId)) {
    return []
  }
  const config = TUI_AGENT_CONFIG[agentId]
  return [...getTuiAgentDetectCommands(config), config.launchCmd]
}

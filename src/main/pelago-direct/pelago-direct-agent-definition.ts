// Static structured-agent definition for Pelago Direct (built-in in-process zero-CLI HTTP agent).
import type { DirectoryAccountAgentDefinition } from '../native-chat/agent-session-wire/providers/structured-agent-definition'

export const PELAGO_DIRECT_AGENT: DirectoryAccountAgentDefinition = {
  agent: 'pelago-direct',
  handleTransport: 'pelago-direct',
  accountHomeVariable: 'PELAGO_DIRECT_HOME',
  inProcess: true,
  // Rebuild system prompt from current standing instructions and linked skills on every start.
  instructionsEachStart: true,
  capabilities: {
    rewind: false,
    compact: false,
    compactInstructions: false,
    mcpServers: true,
    threadGoal: false,
    contextUsage: false,
    imagePrompts: true,
    steering: 'queue',
    approvalEnforcement: 'provider'
  },
  restingOptions: {
    acceptsKey: (key) => key === 'model' || key === 'effort' || key === 'interactionMode',
    fallbackModels: () => null,
    effortDefaultsToModel: true
  }
}

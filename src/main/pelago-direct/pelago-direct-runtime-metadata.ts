// Runtime metadata registration for Pelago Direct (zero CLI lookup; uses `builtinReady`).
import { join } from 'node:path'
import { agentSessionAccountHome } from '../../shared/agent-session/lifecycle/accounts/agent-session-account-home'
import type { StructuredAgentRuntimeMetadata } from '../runtime/agent-session/installation/structured-agent-runtime-registration-types'
import { PELAGO_DIRECT_AGENT } from './pelago-direct-agent-definition'
import {
  createPelagoDirectModelCatalogProbe,
  isPelagoDirectReady
} from './pelago-direct-model-catalog'
import { supportsPelagoDirectLocation } from './pelago-direct-session-adapter'

export const PELAGO_DIRECT_RUNTIME_METADATA: StructuredAgentRuntimeMetadata = {
  definition: PELAGO_DIRECT_AGENT,
  modelCatalog: () => ({
    kind: 'probe',
    listingNamesConfiguredModel: true,
    probe: createPelagoDirectModelCatalogProbe()
  }),
  transcriptImport: null,
  sessionHistory: {
    rowAgents: [],
    rowSessionId: (link) => link.handle.nativeId,
    parseResumeArgs: () => null
  },
  supportsLocation: supportsPelagoDirectLocation,
  chatProgram: {
    builtinReady: isPelagoDirectReady,
    resolve: (env) => ({ command: 'pelago-direct', prefixArgs: [], env })
  },
  resolveAccountHome: async (_request, services) =>
    agentSessionAccountHome(PELAGO_DIRECT_AGENT, join(services.stateDirectory, 'pelago-direct'))
}

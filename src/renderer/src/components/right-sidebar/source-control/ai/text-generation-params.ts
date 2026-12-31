import { isExternalAgentVisibleInPelago } from '../../../../../../shared/agent-launch/catalog/pelago-external-agent-policy'
import type { TuiAgent } from '../../../../../../shared/agent-launch/catalog/tui-agent'
import type { AgentPickerEntry } from '../../../../../../shared/agent-launch/picker/agent-launch-picker'
import {
  CUSTOM_AGENT_ID,
  getCommitMessageAgentCapability,
  isCustomAgentId,
  listCommitMessageAgentCapabilities
} from '../../../../../../shared/source-control/ai/generation/commit-message-agent-spec'
import type { SourceControlTextActionId } from '../../../../../../shared/source-control/ai/recipes/source-control-ai-actions'
import type { ResolvedSourceControlAiGenerationParams } from '../../../../../../shared/source-control/ai/source-control-ai-operation-resolution'
import type { GlobalSettings } from '../../../../../../shared/settings/global-settings-types'
import { getAgentCatalog } from '@/lib/agent-catalog/agent-catalog'

export type CommitMessageGenerationAgentChoice =
  | ResolvedSourceControlAiGenerationParams['agentId']
  | ''

export function buildTextGenerationDialogEntries(args: {
  actionId: SourceControlTextActionId
  disabledTuiAgents?: readonly TuiAgent[]
  pelagoEnabledExternalAgents?: readonly TuiAgent[]
  preservedAgentId: TuiAgent | null
}): AgentPickerEntry[] {
  const catalog = getAgentCatalog()
  return listCommitMessageAgentCapabilities(args.actionId)
    .filter(
      (capability) =>
        capability.id === args.preservedAgentId ||
        isExternalAgentVisibleInPelago(capability.id, {
          disabledTuiAgents: args.disabledTuiAgents,
          pelagoEnabledExternalAgents: args.pelagoEnabledExternalAgents ?? []
        })
    )
    .map((capability) => {
      const isDirect = capability.id === 'pelago-direct'
      return {
        agent: capability.id,
        label: catalog.find((agent) => agent.id === capability.id)?.label ?? capability.id,
        rows: [{ agent: capability.id, kind: isDirect ? 'chat' : 'cli' }],
        surfaces: [isDirect ? 'chat' : 'terminal'],
        defaultSurface: isDirect ? 'chat' : 'terminal',
        terminal: {},
        structured: {},
        catalog: { origin: 'unknown' },
        arguments: ''
      }
    })
}

export function buildCommitMessageGenerationParams(args: {
  agentId: CommitMessageGenerationAgentChoice
  commandTemplate: string
  agentArgs?: string
  baseParams: ResolvedSourceControlAiGenerationParams | null
  settings: Pick<GlobalSettings, 'agentCmdOverrides'> | null | undefined
  customAgentCommand?: string
}): ResolvedSourceControlAiGenerationParams | null {
  if (!args.agentId) {
    return null
  }
  if (isCustomAgentId(args.agentId)) {
    return {
      agentId: CUSTOM_AGENT_ID,
      model: '',
      customPrompt: args.baseParams?.customPrompt,
      commandInputTemplate: args.commandTemplate,
      ...(args.agentArgs !== undefined ? { agentArgs: args.agentArgs } : {}),
      customAgentCommand: args.baseParams?.customAgentCommand ?? args.customAgentCommand ?? ''
    }
  }
  const capability = getCommitMessageAgentCapability(args.agentId)
  if (!capability) {
    return null
  }
  const sameResolvedAgent = args.baseParams?.agentId === args.agentId
  const baseModel = sameResolvedAgent ? args.baseParams?.model : undefined
  const usesOrcaDefaultModel = !baseModel || args.baseParams?.usesOrcaDefaultModel === true
  const modelId = baseModel || capability.defaultModelId
  const model = capability.models.find((candidate) => candidate.id === modelId)
  const thinkingLevel =
    sameResolvedAgent && args.baseParams?.thinkingLevel
      ? args.baseParams.thinkingLevel
      : model?.defaultThinkingLevel
  const agentCommandOverride = args.settings?.agentCmdOverrides?.[args.agentId]?.trim()
  const customAgentCommand = args.baseParams?.customAgentCommand ?? args.customAgentCommand
  return {
    agentId: args.agentId,
    model: modelId,
    ...(usesOrcaDefaultModel ? { usesOrcaDefaultModel: true } : {}),
    ...(thinkingLevel ? { thinkingLevel } : {}),
    commandInputTemplate: args.commandTemplate,
    ...(args.agentArgs !== undefined && args.agentId !== 'pelago-direct'
      ? { agentArgs: args.agentArgs }
      : {}),
    ...(customAgentCommand ? { customAgentCommand } : {}),
    ...(agentCommandOverride ? { agentCommandOverride } : {})
  }
}

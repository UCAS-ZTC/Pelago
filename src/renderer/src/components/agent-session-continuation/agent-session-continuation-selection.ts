import {
  agentPickerFreshLaunchInputs,
  type AgentPickerDraft,
  type AgentPickerEntry
} from '../../../../shared/agent-launch/picker/agent-launch-picker'
import {
  isTuiAgent,
  TUI_AGENT_CONFIG
} from '../../../../shared/agent-launch/catalog/tui-agent-config'
import type { TuiAgent } from '../../../../shared/agent-launch/catalog/tui-agent'
import { isBotAgent, type BotAgent } from '../../../../shared/bot-types'
import { isManagedModelFabricAgent } from '../../../../shared/model-fabric/model-fabric-harness-capabilities'
import type { ModelFabricSelectionRef } from '../../../../shared/model-fabric/model-fabric-identifiers'

export function buildContinuationFreshLaunchProps(args: {
  draft?: AgentPickerDraft
  entry?: AgentPickerEntry
  modelFabric?: ModelFabricSelectionRef
  route: string
  executionHostId?: Parameters<typeof agentPickerFreshLaunchInputs>[1]['executionHostId'] | null
}) {
  if (args.modelFabric) {
    return { modelFabric: args.modelFabric }
  }
  if (!args.draft) {
    return {}
  }
  return agentPickerFreshLaunchInputs(
    args.draft,
    {
      surface: args.route === 'terminal-tui' ? 'terminal' : 'chat',
      executionHostId: args.executionHostId ?? undefined
    },
    args.entry
  )
}

export function filterPickableManagedFabricAgents(pickable: readonly TuiAgent[]): BotAgent[] {
  return pickable.filter(
    (agent): agent is BotAgent => isBotAgent(agent) && isManagedModelFabricAgent(agent)
  )
}

export function resolveContinuationModelFabricAgent(args: {
  nextAgent: BotAgent | null
  nextFabric: ModelFabricSelectionRef | null
  selectedAgent: TuiAgent | null
  pickable: readonly TuiAgent[]
  pickableManaged: readonly BotAgent[]
}): TuiAgent | null {
  const candidate =
    args.nextAgent && isTuiAgent(args.nextAgent) ? args.nextAgent : args.selectedAgent
  if (candidate && args.pickable.includes(candidate)) {
    return candidate
  }
  const fallback = args.nextFabric ? args.pickableManaged[0] : args.selectedAgent
  return fallback && isTuiAgent(fallback) && args.pickable.includes(fallback) ? fallback : null
}

export function isContinuationAgentAllowed(
  agent: TuiAgent,
  sourceAgent: TuiAgent | null | undefined,
  avoidSourceAgent = false
): boolean {
  // Launch modes of the same CLI still share its usage limit.
  return (
    !avoidSourceAgent ||
    !sourceAgent ||
    TUI_AGENT_CONFIG[agent].expectedProcess !== TUI_AGENT_CONFIG[sourceAgent].expectedProcess
  )
}

export function chooseInitialContinuationAgent(args: {
  availableAgents: TuiAgent[]
  automaticAgents: readonly TuiAgent[]
  sourceAgent: TuiAgent | null
  defaultAgent: unknown
}): TuiAgent | null {
  if (args.sourceAgent && args.availableAgents.includes(args.sourceAgent)) {
    return args.sourceAgent
  }
  if (isTuiAgent(args.defaultAgent) && args.availableAgents.includes(args.defaultAgent)) {
    return args.defaultAgent
  }
  return args.automaticAgents[0] ?? null
}

type TranslateFn = (key: string, fallback: string, vars?: Record<string, string>) => string

export function formatContinuationAgentStatus(args: {
  t: TranslateFn
  preparing: boolean
  detecting: boolean
  settledEmpty: boolean
  detectionFailed: boolean
  onlySourceFamilyOffered: boolean
  sourceAgentLabel: string | null
}): string | null {
  const { t } = args
  if (args.preparing) {
    return t(
      'components.agentSessionContinuation.preparingContext',
      'Preparing saved chat context…'
    )
  }
  if (args.detecting) {
    return t(
      'components.agentSessionContinuation.detectingAgents',
      'Detecting Agents on this workspace host…'
    )
  }
  if (!args.settledEmpty || args.detectionFailed) {
    return null
  }
  if (args.onlySourceFamilyOffered && args.sourceAgentLabel) {
    return t(
      'components.agentSessionContinuation.onlySourceFamilyDetected',
      'Only Agents sharing the usage limit with {{agent}} are available on this workspace host. Enable or install a different Agent.',
      { agent: args.sourceAgentLabel }
    )
  }
  return t(
    'components.agentSessionContinuation.noAgents',
    'No enabled agents were detected on this workspace host.'
  )
}

export function buildContinuationFabricPick(args: {
  nextAgent: BotAgent | null
  nextFabric: ModelFabricSelectionRef | null
  selectedAgent: TuiAgent | null
  pickable: readonly TuiAgent[]
  pickableManaged: readonly BotAgent[]
  currentSurface?: 'chat' | 'terminal'
}) {
  const agent = resolveContinuationModelFabricAgent(args)
  if (!agent) {
    return null
  }
  return {
    agent,
    surface: args.nextFabric ? ('chat' as const) : args.currentSurface,
    ...(args.nextFabric ? { modelFabric: args.nextFabric } : {})
  }
}

export function formatContinuationDialogMeta(
  t: TranslateFn,
  sourceAgentLabel: string | null,
  sourceLabel: string
): string {
  return sourceAgentLabel
    ? t(
        'components.agentSessionContinuation.metaWithAgent',
        'From {{agent}} · {{session}} · original stays unchanged',
        { agent: sourceAgentLabel, session: sourceLabel }
      )
    : t('components.agentSessionContinuation.meta', '{{session}} · original stays unchanged', {
        session: sourceLabel
      })
}

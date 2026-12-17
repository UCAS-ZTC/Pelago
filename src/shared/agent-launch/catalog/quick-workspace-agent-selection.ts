import type { TuiAgent } from './tui-agent'
import { isExternalAgentVisibleInPelago } from './pelago-external-agent-policy'
import {
  isTuiAgentEnabled,
  normalizeDisabledTuiAgents,
  pickTuiAgent,
  TUI_AGENT_AUTO_PICK_ORDER
} from './tui-agent-selection'

/** `offeredAgentIds`: chosen agents that open as a chat without a CLI; auto-picks stay detected. */
export function pickQuickWorkspaceAgent(
  preferred: TuiAgent | 'blank' | null | undefined,
  detectedAgentIds: Iterable<TuiAgent> | null,
  disabledTuiAgents?: Iterable<unknown> | null,
  offeredAgentIds?: ReadonlySet<TuiAgent> | null,
  chosenUsable?: (agent: TuiAgent) => boolean,
  enabledExternalAgents?: readonly TuiAgent[] | null
): TuiAgent | null {
  const candidates = detectedAgentIds ?? TUI_AGENT_AUTO_PICK_ORDER
  return pickTuiAgent(
    preferred,
    candidates,
    disabledTuiAgents,
    (agent) => Boolean(offeredAgentIds?.has(agent) || chosenUsable?.(agent)),
    enabledExternalAgents
  )
}

function hasDetectedAgent(detectedAgentIds: Iterable<TuiAgent>, agent: TuiAgent): boolean {
  if (detectedAgentIds instanceof Set) {
    return detectedAgentIds.has(agent)
  }
  for (const detectedAgentId of detectedAgentIds) {
    if (detectedAgentId === agent) {
      return true
    }
  }
  return false
}

function isAllowedByExternalPolicy(
  agent: TuiAgent,
  disabledTuiAgents?: Iterable<unknown> | null,
  enabledExternalAgents?: readonly TuiAgent[] | null
): boolean {
  if (!isTuiAgentEnabled(agent, disabledTuiAgents)) {
    return false
  }
  if (enabledExternalAgents === undefined || enabledExternalAgents === null) {
    return true
  }
  return isExternalAgentVisibleInPelago(agent, {
    disabledTuiAgents: normalizeDisabledTuiAgents(disabledTuiAgents),
    pelagoEnabledExternalAgents: enabledExternalAgents
  })
}

function isQuickWorkspaceAgentAvailable(
  agent: TuiAgent,
  detectedAgentIds: Iterable<TuiAgent> | null,
  disabledTuiAgents?: Iterable<unknown> | null,
  enabledExternalAgents?: readonly TuiAgent[] | null
): boolean {
  if (!isAllowedByExternalPolicy(agent, disabledTuiAgents, enabledExternalAgents)) {
    return false
  }
  return detectedAgentIds === null || hasDetectedAgent(detectedAgentIds, agent)
}

export function resolveQuickWorkspaceAgentSelection({
  quickAgentOverride,
  preferredQuickAgent,
  detectedAgentIds,
  disabledTuiAgents,
  enabledExternalAgents,
  offeredAgentIds,
  selectedChoiceUnresolved = false
}: {
  offeredAgentIds?: ReadonlySet<TuiAgent> | null
  selectedChoiceUnresolved?: boolean
  quickAgentOverride: TuiAgent | null | undefined
  preferredQuickAgent: TuiAgent | null
  detectedAgentIds: Iterable<TuiAgent> | null
  disabledTuiAgents?: Iterable<unknown> | null
  enabledExternalAgents?: readonly TuiAgent[] | null
}): {
  quickAgent: TuiAgent | null
  quickAgentOverride: TuiAgent | null | undefined
} {
  if (quickAgentOverride === undefined || quickAgentOverride === null) {
    return {
      quickAgent: quickAgentOverride === undefined ? preferredQuickAgent : null,
      quickAgentOverride
    }
  }
  if (
    isAllowedByExternalPolicy(quickAgentOverride, disabledTuiAgents, enabledExternalAgents) &&
    (selectedChoiceUnresolved ||
      offeredAgentIds?.has(quickAgentOverride) ||
      isQuickWorkspaceAgentAvailable(
        quickAgentOverride,
        detectedAgentIds,
        disabledTuiAgents,
        enabledExternalAgents
      ))
  ) {
    return { quickAgent: quickAgentOverride, quickAgentOverride }
  }
  return { quickAgent: preferredQuickAgent, quickAgentOverride: preferredQuickAgent }
}

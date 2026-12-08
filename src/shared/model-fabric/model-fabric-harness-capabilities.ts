// Static BYOK capability matrix mapping every BotAgent harness to its Model Fabric v1 compatibility.
import { BOT_AGENTS, type BotAgent } from '../bots/bot-agent-ids'
import type { ModelFabricProtocol } from './model-fabric-identifiers'

export type HarnessByokCapability =
  | {
      byokMode: 'managed'
      wireProtocol: ModelFabricProtocol
      compatibleUpstreams: readonly ModelFabricProtocol[]
    }
  | {
      byokMode: 'native-only'
      reason: 'closed-subscription' | 'unverified-cli'
    }

const MANAGED_HARNESS_MAP: Partial<Record<BotAgent, HarnessByokCapability>> = {
  claude: {
    byokMode: 'managed',
    wireProtocol: 'anthropic-messages',
    compatibleUpstreams: ['anthropic-messages', 'openai-chat']
  },
  codex: {
    byokMode: 'managed',
    wireProtocol: 'openai-responses',
    compatibleUpstreams: ['openai-responses']
  },
  antigravity: {
    byokMode: 'managed',
    wireProtocol: 'gemini',
    compatibleUpstreams: ['gemini']
  }
}

const CLOSED_SUBSCRIPTION_HARNESSES = new Set<BotAgent>(['cursor', 'copilot', 'kiro', 'devin'])

export function getHarnessByokCapability(agent: BotAgent): HarnessByokCapability {
  const managed = MANAGED_HARNESS_MAP[agent]
  if (managed) {
    return managed
  }
  return {
    byokMode: 'native-only',
    reason: CLOSED_SUBSCRIPTION_HARNESSES.has(agent) ? 'closed-subscription' : 'unverified-cli'
  }
}

/** True when `agent` can route through Model Fabric v1 to an upstream speaking `protocol`. */
export function isHarnessCompatibleWithProtocol(
  agent: BotAgent,
  protocol: ModelFabricProtocol
): boolean {
  const capability = getHarnessByokCapability(agent)
  return capability.byokMode === 'managed' && capability.compatibleUpstreams.includes(protocol)
}

const HARNESS_PRIORITY_BY_PROTOCOL: Record<ModelFabricProtocol, readonly BotAgent[]> = {
  'anthropic-messages': ['claude'],
  'openai-chat': ['claude'],
  'openai-responses': ['codex'],
  gemini: ['antigravity']
}

/** Picks the preferred compatible harness for `protocol`; returns `null` if `installedAgents` has no match. */
export function pickDefaultHarnessForProtocol(
  protocol: ModelFabricProtocol,
  installedAgents?: ReadonlySet<BotAgent>
): BotAgent | null {
  const order = HARNESS_PRIORITY_BY_PROTOCOL[protocol]
  if (installedAgents !== undefined) {
    return order.find((agent) => installedAgents.has(agent)) ?? null
  }
  return order[0] ?? null
}

/** Lists all `BOT_AGENTS` compatible with `protocol` in Model Fabric v1. */
export function listCompatibleHarnesses(protocol: ModelFabricProtocol): BotAgent[] {
  return BOT_AGENTS.filter((agent) => isHarnessCompatibleWithProtocol(agent, protocol))
}

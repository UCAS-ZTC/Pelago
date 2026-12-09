// Static BYOK capability matrix mapping every BotAgent harness to its Model Fabric v2 compatibility.
import { BOT_AGENTS, type BotAgent } from '../bots/bot-agent-ids'
import type { ModelFabricProtocol } from './model-fabric-identifiers'

const ALL_MANAGED_UPSTREAMS: readonly ModelFabricProtocol[] = [
  'anthropic-messages',
  'openai-chat',
  'openai-responses',
  'gemini'
]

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
    compatibleUpstreams: ALL_MANAGED_UPSTREAMS
  },
  codex: {
    byokMode: 'managed',
    wireProtocol: 'openai-responses',
    compatibleUpstreams: ALL_MANAGED_UPSTREAMS
  },
  antigravity: {
    byokMode: 'managed',
    wireProtocol: 'gemini',
    compatibleUpstreams: ALL_MANAGED_UPSTREAMS
  },
  'pelago-direct': {
    byokMode: 'managed',
    wireProtocol: 'openai-chat',
    compatibleUpstreams: ALL_MANAGED_UPSTREAMS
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

/** True when `agent` can route through Model Fabric to an upstream speaking `protocol`. */
export function isHarnessCompatibleWithProtocol(
  agent: BotAgent,
  protocol: ModelFabricProtocol
): boolean {
  const capability = getHarnessByokCapability(agent)
  return capability.byokMode === 'managed' && capability.compatibleUpstreams.includes(protocol)
}

const HARNESS_PRIORITY_BY_PROTOCOL: Record<ModelFabricProtocol, readonly BotAgent[]> = {
  'anthropic-messages': ['claude', 'codex', 'antigravity', 'pelago-direct'],
  'openai-chat': ['claude', 'codex', 'antigravity', 'pelago-direct'],
  'openai-responses': ['codex', 'claude', 'antigravity', 'pelago-direct'],
  gemini: ['antigravity', 'claude', 'codex', 'pelago-direct']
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

/** Lists all `BOT_AGENTS` compatible with `protocol` in Model Fabric. */
export function listCompatibleHarnesses(protocol: ModelFabricProtocol): BotAgent[] {
  return BOT_AGENTS.filter((agent) => isHarnessCompatibleWithProtocol(agent, protocol))
}

/** True when `agent` is a registered harness with managed Model Fabric gateway routing. */
export function isManagedModelFabricAgent(agent: string): agent is BotAgent {
  const matched = BOT_AGENTS.find((candidate) => candidate === agent)
  return matched !== undefined && MANAGED_HARNESS_MAP[matched]?.byokMode === 'managed'
}

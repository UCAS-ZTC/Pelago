// Pure encoding, decoding & opt-in harness helpers for PelagoBotModelFabricPicker.
import type { Translate } from '@/i18n/use-translate'
import { isExternalAgentVisibleInPelago } from '../../../../shared/agent-launch/catalog/pelago-external-agent-policy'
import { BOT_AGENTS, type BotAgent } from '../../../../shared/bot-types'
import {
  isHarnessCompatibleWithProtocol,
  pickDefaultHarnessForProtocol
} from '../../../../shared/model-fabric/model-fabric-harness-capabilities'
import type { ModelFabricProtocol } from '../../../../shared/model-fabric/model-fabric-schemas'
import type { GlobalSettings } from '../../../../shared/settings/global-settings-types'

export const NATIVE_VALUE = '__native__'
export const CUSTOM_PREFIX = '__custom__:'

const CORE_MANAGED_HARNESSES: readonly BotAgent[] = [
  'pelago-direct',
  'claude',
  'codex',
  'antigravity'
]
const REMOTE_MANAGED_HARNESSES: readonly BotAgent[] = ['claude', 'codex', 'antigravity']

export function encodeBotModelFabricSelection(providerId: string, modelId: string): string {
  return `m:${providerId}\u0000${modelId}`
}

export function decodeBotModelFabricSelection(
  raw: string
):
  | { kind: 'native' }
  | { kind: 'custom'; providerId: string }
  | { kind: 'model'; providerId: string; modelId: string } {
  if (raw === NATIVE_VALUE) {
    return { kind: 'native' }
  }
  if (raw.startsWith(CUSTOM_PREFIX)) {
    return { kind: 'custom', providerId: raw.slice(CUSTOM_PREFIX.length) }
  }
  if (raw.startsWith('m:')) {
    const rest = raw.slice(2)
    const sep = rest.indexOf('\u0000')
    if (sep > 0) {
      return { kind: 'model', providerId: rest.slice(0, sep), modelId: rest.slice(sep + 1) }
    }
  }
  return { kind: 'native' }
}

export function resolveBotModelFabricHarnessCandidates(args: {
  isLocalHost: boolean
  agent: BotAgent
  installedAgents?: readonly BotAgent[]
  settings: GlobalSettings | null
}): { candidates: readonly BotAgent[]; installedSet: Set<BotAgent> | undefined } {
  const { isLocalHost, agent, installedAgents, settings } = args
  const visibleInstalled =
    installedAgents && installedAgents.length > 0
      ? isLocalHost
        ? installedAgents.filter((a) => isExternalAgentVisibleInPelago(a, settings))
        : [...installedAgents]
      : undefined
  const installedSet =
    visibleInstalled && visibleInstalled.length > 0 ? new Set(visibleInstalled) : undefined
  const coreHarnesses = isLocalHost
    ? CORE_MANAGED_HARNESSES.filter((h) => isExternalAgentVisibleInPelago(h, settings))
    : REMOTE_MANAGED_HARNESSES
  const candidates: readonly BotAgent[] = isLocalHost
    ? [...new Set<BotAgent>([...(visibleInstalled ?? []), agent, ...coreHarnesses])]
    : installedAgents && installedAgents.length > 0
      ? [...new Set<BotAgent>([...installedAgents, agent, ...coreHarnesses])]
      : BOT_AGENTS
  return { candidates, installedSet }
}

export function pickBestBotModelFabricAgent(args: {
  agent: BotAgent
  proto: ModelFabricProtocol | undefined
  isLocalHost: boolean
  installedSet: Set<BotAgent> | undefined
  settings: GlobalSettings | null
}): BotAgent {
  const { agent, proto, isLocalHost, installedSet, settings } = args
  if (!proto || isHarnessCompatibleWithProtocol(agent, proto)) {
    return agent
  }
  if (isLocalHost && isExternalAgentVisibleInPelago('pelago-direct', settings)) {
    return 'pelago-direct'
  }
  const visibleCandidates = new Set<BotAgent>(
    (isLocalHost
      ? CORE_MANAGED_HARNESSES.filter((h) => isExternalAgentVisibleInPelago(h, settings))
      : REMOTE_MANAGED_HARNESSES
    ).filter((h) => !installedSet || installedSet.has(h))
  )
  return (
    (visibleCandidates.size > 0
      ? pickDefaultHarnessForProtocol(proto, visibleCandidates)
      : undefined) ??
    (!isLocalHost ? pickDefaultHarnessForProtocol(proto) : undefined) ??
    agent
  )
}

export function resolveModelFabricDefaultCopy(
  agent: BotAgent,
  t: Translate
): { badge: string; option: string; warnMissing: string } {
  if (agent === 'pelago-direct') {
    return {
      badge: t('pelago.modelFabric.picker.directDefaultBadge', 'Pelago Direct'),
      option: t(
        'pelago.modelFabric.picker.directDefaultOption',
        'Use global default Pelago Direct / Model Routing Center model'
      ),
      warnMissing: t(
        'pelago.modelFabric.picker.warnMissingDirect',
        'Selected provider was deleted. Pick another model or revert to the global default.'
      )
    }
  }
  return {
    badge: t('pelago.modelFabric.picker.nativeBadge', 'Native CLI'),
    option: t('pelago.modelFabric.picker.nativeOption', 'Use native CLI model (default)'),
    warnMissing: t(
      'pelago.modelFabric.picker.warnMissing',
      'Selected provider was deleted. Pick another model or revert to Native CLI.'
    )
  }
}

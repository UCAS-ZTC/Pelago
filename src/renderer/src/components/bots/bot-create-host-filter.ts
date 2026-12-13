// Fail-closed host allowlist filtering for New bot creation so restricted flows never fall back to local.
import type { Translate } from '@/i18n/use-translate'
import { getTranslatedExecutionHostLabel } from '@/runtime/hosts/display/execution-host-label'
import {
  canonicalExecutionHostId,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import type { BotCreateHost } from './bot-create-hosts'

export function canonicalizeAllowedHostKey(
  only: readonly ExecutionHostId[] | undefined
): string | undefined {
  return only === undefined
    ? undefined
    : only.map((id) => canonicalExecutionHostId(id) ?? id).join('\n')
}

export function filterAllowedBotCreateHosts(
  all: readonly BotCreateHost[],
  onlyKey: string | undefined,
  canonicalInitialHostId: ExecutionHostId,
  offerHost: BotCreateHost | undefined,
  t: Translate
): BotCreateHost[] {
  if (onlyKey === undefined) {
    return [...all]
  }
  const allowedList = onlyKey ? onlyKey.split('\n') : []
  const allowed = new Set(allowedList)
  const filtered = all.filter((host) => host.blocked !== 'needs-server' && allowed.has(host.hostId))
  if (filtered.length > 0) {
    return filtered
  }
  if (offerHost) {
    return [{ ...offerHost, hostId: canonicalInitialHostId, blocked: 'offline' as const }]
  }
  const fallbackId = (allowedList.find((id) => Boolean(canonicalExecutionHostId(id))) ??
    canonicalInitialHostId) as ExecutionHostId
  const matched = all.find((host) => host.hostId === fallbackId)
  if (matched && allowed.has(fallbackId) && matched.blocked) {
    return [matched]
  }
  return [
    {
      hostId: fallbackId,
      label: matched?.label ?? getTranslatedExecutionHostLabel(fallbackId, t),
      blocked: 'offline' as const
    }
  ]
}

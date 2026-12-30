// Typed renderer RPC client for scheduled-task needs_owner resolution and per-bot daily pause.
import { ownBotHost } from '@/lib/bot-hosts'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import type { PelagoOrgRpcTarget } from './pelago-org-client'

const defaultTarget = (): PelagoOrgRpcTarget => ownBotHost().target

export function resolveAutomationNeedsOwnerRpc(
  automationId: string,
  target: PelagoOrgRpcTarget = defaultTarget()
): Promise<{ automationId: string; resolved: boolean; count: number }> {
  return callRuntimeRpc(target, 'automation.needsOwner.resolve', { automationId })
}

export function pauseBotSchedulesTodayRpc(
  params: { botId: string; dayKey?: string; sourceAutomationId?: string; paused?: boolean },
  target: PelagoOrgRpcTarget = defaultTarget()
): Promise<{ botId: string; dayKey: string; paused: boolean }> {
  return callRuntimeRpc(target, 'automation.needsOwner.pauseBotToday', params)
}

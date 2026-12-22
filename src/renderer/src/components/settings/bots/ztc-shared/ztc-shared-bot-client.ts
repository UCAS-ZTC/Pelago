// Typed renderer RPC client for ~/.orca/bots/_shared (global shared instructions, memory, skills, defaults).
import { useEffect, useState } from 'react'
import { i18n } from '@/i18n/i18n'
import { botHostTarget, ownBotHost } from '@/lib/bot-hosts'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import type { ExecutionHostId } from '../../../../../../shared/execution-host/execution-host'
import type { BotMemoryHistoryRow } from '../../../../../../shared/bots/bot-memory-history'
import {
  normalizeSharedSeedLocale,
  type ZtcSharedBotSnapshot
} from '../../../../../../shared/ztc-bots/ztc-shared-bot-contract'
import type { PelagoMemoryProvenanceRecord } from '../../../../../../shared/ztc-bots/pelago-verified-artifact-contract'
import type { PelagoCombatMemoryStatusResponse } from '../../../../../../shared/ztc-bots/pelago-operating-digest-schedule'
import type {
  ZtcSharedBotDefaults,
  ZtcSharedSkillSummary
} from '../../../../../../shared/ztc-bots/ztc-shared-defaults-schema'

export type ZtcSharedRuntimeTarget = Parameters<typeof callRuntimeRpc>[0]

export type ZtcSharedHubData = ZtcSharedBotSnapshot & {
  defaults: ZtcSharedBotDefaults
  sharedSkills: ZtcSharedSkillSummary[]
  memoryProvenance?: PelagoMemoryProvenanceRecord[]
  memoryProvenanceByFact?: Record<string, PelagoMemoryProvenanceRecord>
}

const defaultTarget = (): ZtcSharedRuntimeTarget => ownBotHost().target

export function readZtcSharedHub(
  target: ZtcSharedRuntimeTarget = defaultTarget()
): Promise<ZtcSharedHubData> {
  const rawLocale = i18n.resolvedLanguage || i18n.language
  const locale = rawLocale ? normalizeSharedSeedLocale(rawLocale) : undefined
  return callRuntimeRpc<ZtcSharedHubData>(target, 'bots.shared.get', locale ? { locale } : {})
}

export function saveZtcSharedSoul(
  text: string,
  expectedSignature?: string,
  target: ZtcSharedRuntimeTarget = defaultTarget()
): Promise<
  | { ok: true; soulSignature: string }
  | { ok: false; conflict: true; soul: string; soulSignature: string }
> {
  return callRuntimeRpc(target, 'bots.shared.saveSoul', {
    text,
    ...(expectedSignature !== undefined ? { expectedSignature } : {})
  })
}

export function addZtcSharedMemory(
  text: string,
  target: ZtcSharedRuntimeTarget = defaultTarget()
): Promise<{ alreadyInMemory: boolean; line: string }> {
  return callRuntimeRpc(target, 'bots.shared.memory.add', { text })
}

export function editZtcSharedMemory(
  fact: string,
  text: string,
  target: ZtcSharedRuntimeTarget = defaultTarget()
): Promise<{ alreadyInMemory?: boolean }> {
  return callRuntimeRpc(target, 'bots.shared.memory.edit', { fact, text })
}

export function forgetZtcSharedMemory(
  fact: string,
  target: ZtcSharedRuntimeTarget = defaultTarget()
): Promise<{ forgot: boolean }> {
  return callRuntimeRpc(target, 'bots.shared.memory.forget', { fact })
}

export function readZtcSharedMemoryHistory(
  target: ZtcSharedRuntimeTarget = defaultTarget()
): Promise<{ rows: BotMemoryHistoryRow[] }> {
  return callRuntimeRpc(target, 'bots.shared.memory.history', {})
}

export function undoZtcSharedMemory(
  id: string,
  target: ZtcSharedRuntimeTarget = defaultTarget()
): Promise<{ undone: boolean }> {
  return callRuntimeRpc(target, 'bots.shared.memory.undo', { id })
}

export type CombatMemoryConsolidationRpcResult = {
  ok: boolean
  skippedReason?: 'no_signals' | 'budget_locked' | 'no_model' | 'chief_paused' | 'model_failed'
  sourceCounts: {
    imOwner: number
    desktopOwner: number
    delegations: number
    pipelines: number
    warRooms: number
  }
  createdProposals: { proposalId: string; action: string; targetId: string; summary: string }[]
  deduplicatedCount: number
  lastRunAt: number
}

export function consolidateZtcSharedMemory(
  options?: { lookbackHours?: number; locale?: 'zh' | 'zh-Hant' | 'en' },
  target: ZtcSharedRuntimeTarget = defaultTarget()
): Promise<CombatMemoryConsolidationRpcResult> {
  const rawLocale = i18n.resolvedLanguage || i18n.language
  const locale = options?.locale ?? (rawLocale ? normalizeSharedSeedLocale(rawLocale) : undefined)
  return callRuntimeRpc(target, 'bots.shared.memory.consolidate', {
    ...(options?.lookbackHours ? { lookbackHours: options.lookbackHours } : {}),
    ...(locale ? { locale } : {})
  })
}

export function fetchCombatMemoryStatus(
  target: ZtcSharedRuntimeTarget = defaultTarget()
): Promise<PelagoCombatMemoryStatusResponse> {
  return callRuntimeRpc(target, 'bots.shared.memory.status', {})
}

export function readZtcSharedTopic(
  name: string,
  target: ZtcSharedRuntimeTarget = defaultTarget()
): Promise<{ name: string; content: string | null }> {
  return callRuntimeRpc(target, 'bots.shared.topic.read', { name })
}

export function saveZtcSharedTopic(
  name: string,
  content: string,
  target: ZtcSharedRuntimeTarget = defaultTarget()
): Promise<{ saved: string }> {
  return callRuntimeRpc(target, 'bots.shared.topic.write', { name, content })
}

export function deleteZtcSharedTopic(
  name: string,
  target: ZtcSharedRuntimeTarget = defaultTarget()
): Promise<{ deleted: boolean }> {
  return callRuntimeRpc(target, 'bots.shared.topic.delete', { name })
}

export function saveZtcSharedDefaults(
  defaults: ZtcSharedBotDefaults,
  target: ZtcSharedRuntimeTarget = defaultTarget()
): Promise<{ defaults: ZtcSharedBotDefaults }> {
  return callRuntimeRpc(target, 'bots.shared.saveDefaults', { defaults })
}

export function useZtcSharedBotDefaults(
  hostId: ExecutionHostId | null | undefined,
  enabled: boolean
): ZtcSharedBotDefaults | null {
  const [defaults, setDefaults] = useState<ZtcSharedBotDefaults | null>(null)
  useEffect(() => {
    if (!enabled || !hostId) {
      return
    }
    let live = true
    void readZtcSharedHub(botHostTarget(hostId))
      .then((hub) => {
        if (live) {
          setDefaults(hub.defaults)
        }
      })
      .catch(() => {})
    return () => {
      live = false
    }
  }, [enabled, hostId])
  return defaults
}

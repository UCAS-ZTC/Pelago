// Live handle registry and persistence facade for `pelago bot model run` subtasks (runs/stop + restart recovery).
import { BoundedMap } from '../../../shared/collections/bounded-map'
import type {
  PelagoModelSubrunDeliveryState,
  PelagoModelSubrunRecord,
  PelagoModelSubrunStatus
} from '../../../shared/ztc-bots/pelago-model-subrun-types'
import { stopChat } from '../../external-conversations/external-conversation-chat'
import { hasTurnReadExternalContent } from '../../pelago-direct/pelago-direct-turn-external-reads'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { requireStructuredHost } from '../bot-structured-host'
import { getHostModelLedgerRemote } from './pelago-model-ledger-singleton'
import type { ListModelSubrunsFilter } from './pelago-model-subrun-store'

type LiveSubrunHandle = {
  record: PelagoModelSubrunRecord
  controller: AbortController
  currentChildSessionId: string
  canceled: boolean
}

const MAX_MEM_SUBRUNS = 512
const liveHandles = new Map<string, LiveSubrunHandle>()
const memRecords = new BoundedMap<string, PelagoModelSubrunRecord>({ maxEntries: MAX_MEM_SUBRUNS })
const taintedSubrunIds = new BoundedMap<string, boolean>({ maxEntries: MAX_MEM_SUBRUNS })

export function didSubrunReadExternalContent(runId: string, childSessionId?: string | null): boolean {
  return (
    taintedSubrunIds.get(runId) === true ||
    Boolean(childSessionId && hasTurnReadExternalContent(childSessionId))
  )
}

function tryLedgerRemote() {
  try {
    return getHostModelLedgerRemote()
  } catch {
    return null
  }
}

function mirrorRecord(record: PelagoModelSubrunRecord): void {
  memRecords.set(record.runId, record)
  const live = liveHandles.get(record.runId)
  if (live) {
    live.record = record
    live.currentChildSessionId = record.childSessionId
  }
}

export async function registerSubrunRecord(
  record: PelagoModelSubrunRecord,
  controller: AbortController
): Promise<void> {
  liveHandles.set(record.runId, {
    record,
    controller,
    currentChildSessionId: record.childSessionId,
    canceled: false
  })
  memRecords.set(record.runId, record)
  const ledger = tryLedgerRemote()
  if (ledger) {
    await ledger.upsertModelSubrun(record).catch(() => undefined)
  }
}

export async function updateSubrunChildSession(
  runId: string,
  childSessionId: string,
  patch?: Partial<Pick<PelagoModelSubrunRecord, 'agent' | 'providerId' | 'model' | 'tier'>>
): Promise<void> {
  const existing = liveHandles.get(runId)?.record ?? memRecords.get(runId)
  if (!existing) {
    return
  }
  if (hasTurnReadExternalContent(existing.childSessionId)) {
    taintedSubrunIds.set(runId, true)
  }
  const updated: PelagoModelSubrunRecord = {
    ...existing,
    ...patch,
    childSessionId,
    updatedAt: Date.now()
  }
  mirrorRecord(updated)
  const ledger = tryLedgerRemote()
  if (ledger) {
    await ledger.upsertModelSubrun(updated).catch(() => undefined)
  }
}

export function isSubrunCanceled(runId: string): boolean {
  return liveHandles.get(runId)?.canceled === true || memRecords.get(runId)?.status === 'canceled'
}

export async function settleSubrunRecord(
  runId: string,
  patch: {
    status: Exclude<PelagoModelSubrunStatus, 'running'>
    summary?: string | null
    modifiedFiles?: string[]
    errorMessage?: string | null
    deliveryState?: PelagoModelSubrunDeliveryState
    childSessionId?: string
    agent?: PelagoModelSubrunRecord['agent']
    providerId?: string | null
    model?: string | null
    tier?: PelagoModelSubrunRecord['tier']
  }
): Promise<PelagoModelSubrunRecord | null> {
  const live = liveHandles.get(runId)
  const existing = live?.record ?? memRecords.get(runId)
  if (!existing) {
    return null
  }
  if (
    hasTurnReadExternalContent(existing.childSessionId) ||
    Boolean(patch.childSessionId && hasTurnReadExternalContent(patch.childSessionId))
  ) {
    taintedSubrunIds.set(runId, true)
  }
  const now = Date.now()
  const finalStatus: PelagoModelSubrunStatus =
    live?.canceled || existing.status === 'canceled' ? 'canceled' : patch.status
  const finalDelivery: PelagoModelSubrunDeliveryState =
    finalStatus === 'canceled'
      ? 'none'
      : (patch.deliveryState ?? existing.deliveryState)
  const updated: PelagoModelSubrunRecord = {
    ...existing,
    ...(patch.childSessionId ? { childSessionId: patch.childSessionId } : {}),
    ...(patch.agent ? { agent: patch.agent } : {}),
    ...(patch.providerId !== undefined ? { providerId: patch.providerId } : {}),
    ...(patch.model !== undefined ? { model: patch.model } : {}),
    ...(patch.tier ? { tier: patch.tier } : {}),
    status: finalStatus,
    summary: patch.summary !== undefined ? patch.summary : existing.summary,
    modifiedFiles: patch.modifiedFiles ?? existing.modifiedFiles,
    errorMessage: patch.errorMessage !== undefined ? patch.errorMessage : existing.errorMessage,
    deliveryState: finalDelivery,
    settledAt: existing.settledAt ?? now,
    updatedAt: now
  }
  liveHandles.delete(runId)
  memRecords.set(runId, updated)
  const ledger = tryLedgerRemote()
  if (ledger) {
    await ledger.upsertModelSubrun(updated).catch(() => undefined)
  }
  return updated
}

export async function markSubrunsDelivered(
  runIds: readonly string[],
  deliveryState: PelagoModelSubrunDeliveryState
): Promise<void> {
  const now = Date.now()
  for (const runId of runIds) {
    const rec = memRecords.get(runId)
    if (rec && rec.deliveryState === 'pending') {
      memRecords.set(runId, { ...rec, deliveryState, updatedAt: now })
    }
  }
  const ledger = tryLedgerRemote()
  if (ledger) {
    await ledger.markModelSubrunsDelivered([...runIds], deliveryState, now).catch(() => undefined)
  }
}

export async function getSubrunRecord(idOrSessionId: string): Promise<PelagoModelSubrunRecord | null> {
  const direct = liveHandles.get(idOrSessionId)?.record ?? memRecords.get(idOrSessionId)
  if (direct) {
    return direct
  }
  for (const entry of memRecords.values()) {
    if (entry.childSessionId === idOrSessionId) {
      return entry
    }
  }
  const ledger = tryLedgerRemote()
  if (ledger) {
    const row = await ledger.getModelSubrun(idOrSessionId).catch(() => null)
    if (row) {
      memRecords.set(row.runId, row)
      return row
    }
  }
  return null
}

export async function listSubrunRecords(
  filter: ListModelSubrunsFilter = {}
): Promise<PelagoModelSubrunRecord[]> {
  const merged = new Map<string, PelagoModelSubrunRecord>()
  const ledger = tryLedgerRemote()
  if (ledger) {
    const rows = await ledger.listModelSubruns(filter).catch(() => [])
    for (const row of rows) {
      merged.set(row.runId, row)
    }
  }
  for (const entry of memRecords.values()) {
    if (filter.botId && entry.botId !== filter.botId) { continue }
    if (filter.callerSessionId && entry.callerSessionId !== filter.callerSessionId) { continue }
    if (filter.batchKey && entry.batchKey !== filter.batchKey) { continue }
    if (filter.status && entry.status !== filter.status) { continue }
    if (filter.deliveryState && entry.deliveryState !== filter.deliveryState) { continue }
    const existing = merged.get(entry.runId)
    if (!existing || entry.updatedAt >= existing.updatedAt) {
      merged.set(entry.runId, entry)
    }
  }
  const limit = Math.max(1, Math.min(200, Math.floor(filter.limit ?? 50)))
  return [...merged.values()]
    .sort((a, b) => b.startedAt - a.startedAt)
    .slice(0, limit)
}

/** A chat made for a sub-agent: who asked reads its answer once, and nobody reads it later. */
export const isSubrunChat = (sessionId: string): boolean =>
  [...liveHandles.values()].some((handle) => handle.currentChildSessionId === sessionId) ||
  [...memRecords.values()].some((record) => record.childSessionId === sessionId)

/** True while the given caller session has any active running async model subtask. */
export function hasActiveAsyncSubrunsForSession(sessionId: string): boolean {
  for (const handle of liveHandles.values()) {
    if (
      handle.record.asyncMode &&
      handle.record.status === 'running' &&
      !handle.canceled &&
      handle.record.callerSessionId === sessionId
    ) {
      return true
    }
  }
  return false
}

export function listLiveSubrunIds(): string[] {
  return [...liveHandles.keys()]
}

export async function listSubrunsForCaller(input: {
  isOwner: boolean
  botId?: string
  id?: string
  status?: PelagoModelSubrunStatus
  limit?: number
}): Promise<{ runs: PelagoModelSubrunRecord[]; run: PelagoModelSubrunRecord | null }> {
  if (input.id) {
    const found = await getSubrunRecord(input.id)
    if (!found || (!input.isOwner && found.botId !== input.botId)) {
      return { runs: [], run: null }
    }
    return { runs: [found], run: found }
  }
  const runs = await listSubrunRecords({
    ...(input.isOwner ? (input.botId ? { botId: input.botId } : {}) : { botId: input.botId }),
    ...(input.status ? { status: input.status } : {}),
    limit: input.limit ?? 20
  })
  return { runs, run: null }
}

export async function stopSubrunForCaller(
  runtime: OrcaRuntimeService,
  input: { isOwner: boolean; botId?: string; id: string }
): Promise<{
  ok: true
  stopped: boolean
  run: PelagoModelSubrunRecord
  batchToCheck?: { callerSessionId: string; batchKey: string }
}> {
  const found = await getSubrunRecord(input.id)
  if (!found || (!input.isOwner && found.botId !== input.botId)) {
    throw new Error(`Model subtask "${input.id}" was not found or belongs to another employee.`)
  }
  if (found.status !== 'running') {
    return { ok: true, stopped: false, run: found }
  }
  const live = liveHandles.get(found.runId)
  const targetChildSessionId = live?.currentChildSessionId ?? found.childSessionId
  if (live) {
    live.canceled = true
    live.controller.abort(new Error('Canceled by caller.'))
  }
  const host = await requireStructuredHost(runtime).catch(() => null)
  if (host && targetChildSessionId) {
    await stopChat(host, { sessionId: targetChildSessionId }).catch(() => undefined)
  }
  const settled =
    (await settleSubrunRecord(found.runId, {
      status: 'canceled',
      errorMessage: 'Canceled by caller.',
      deliveryState: 'none'
    })) ?? { ...found, status: 'canceled' as const, deliveryState: 'none' as const }
  return {
    ok: true,
    stopped: true,
    run: settled,
    ...(settled.asyncMode && settled.callerSessionId && settled.batchKey
      ? { batchToCheck: { callerSessionId: settled.callerSessionId, batchKey: settled.batchKey } }
      : {})
  }
}

export function clearModelSubrunRegistryForTests(): void {
  for (const handle of liveHandles.values()) {
    handle.controller.abort(new Error('Cleared for tests'))
  }
  liveHandles.clear()
  memRecords.clear()
  taintedSubrunIds.clear()
}

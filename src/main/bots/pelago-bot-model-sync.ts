import { randomUUID } from 'node:crypto'
import type { Bot } from '../../shared/bot-types'
import type { BotModelSyncWarning } from '../../shared/bots/bot-model-sync'
import { runKeyedSerializedOperation } from '../../shared/concurrency/keyed-serialized-operations'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { runtimeBotGroups } from './bot-group-runtime'
import type { BotSessionSyncSummary, SwitchBotSessionOptions } from './pelago-bot-provider-switch'

export type SyncOptions = Pick<SwitchBotSessionOptions,
  'routingSource' | 'routingReason' | 'preservePermissionMode' | 'forceRestart' | 'outgoingModelFabricActive'
> & { syncGroups?: boolean; preserveHomeModelFabric?: boolean }

type PendingSync = {
  version: string
  /** What each failed session was set to when it failed. */
  selections: ReadonlyMap<string, string | undefined>
  batchId: string
  options: SyncOptions
  home?: string
  // null means the membership lookup failed before we tried any group.
  groups: Set<string> | null
}

const syncQueues = new Map<string, Promise<void>>()
type RetryChoices = Map<string, PendingSync>
const pendingByHost = new WeakMap<OrcaRuntimeService, Map<string, RetryChoices>>()

function version(bot: Bot): string {
  return JSON.stringify([bot.agent, bot.launch, bot.modelFabric, bot.chatSessionId])
}

function groupSessions(runtime: OrcaRuntimeService, botId: string): Map<string, string> {
  const sessions = new Map<string, string>()
  for (const group of runtimeBotGroups(runtime).store.list()) {
    const rooms = [group, ...(group.threads ?? [])]
    for (const [index, room] of rooms.entries()) {
      const thread = group.threads?.[index - 1]
      const label = thread ? `${group.name} / ${thread.title || `#${index}`}` : group.name
      for (const member of room.members) {
        if (member.botId === botId) {
          sessions.set(member.sessionId, label)
        }
      }
    }
  }
  return sessions
}

type SwitchOne = (
  bot: Bot, sessionId: string, background: boolean, options: SyncOptions
) => Promise<{ ok: true; result: { applied: 'immediate' | 'pending' | 'unchanged' } } | { ok: false; error: string }>

/** Reads a session's saved provider and model choice, as one comparable text; undefined when it cannot. */
type ReadSelection = (sessionId: string) => Promise<string | undefined>

/** Only host-owned session IDs are ever retried. Consume each retry once under the same bot lock. */
export function syncModelSessions(
  runtime: OrcaRuntimeService,
  botId: string,
  request: { options: SyncOptions } | { retryId: string },
  switchOne: SwitchOne,
  readSelection: ReadSelection
): Promise<BotSessionSyncSummary> {
  return runKeyedSerializedOperation(syncQueues, botId, async () => {
    const pending = pendingByHost.get(runtime) ?? new Map<string, RetryChoices>()
    pendingByHost.set(runtime, pending)
    const bot = runtime.bots.list().find((entry) => entry.id === botId)
    const choices = pending.get(botId) ?? new Map<string, PendingSync>()
    if (!bot) {
      pending.delete(botId)
      throw new Error('Employee no longer exists.')
    }
    let retry: PendingSync | undefined
    let options: SyncOptions
    if ('retryId' in request) {
      const prior = choices.get(request.retryId)
      if (!prior || prior.version !== version(bot)) {
        throw new Error('The model sync request is no longer current.')
      }
      // Retrying one room invalidates its batch, never the other rooms' buttons.
      for (const [id, entry] of choices) {
        if (id === request.retryId || id === prior.batchId || entry.batchId === request.retryId) {
          choices.delete(id)
        }
      }
      retry = prior
      options = prior.options
    } else {
      choices.clear()
      options = request.options
    }
    const selections = new Map(retry?.selections)
    const botVersion = version(bot)
    if (!choices.size) {
      pending.delete(botId)
    }
    const summary: BotSessionSyncSummary = {
      home: 'skipped', groupSessionsSwitched: 0, groupSessionsFailed: 0
    }
    let stale = false
    let synced = false
    const run = async (id: string, background: boolean) => {
      // Never put an earlier default over a choice made in the session since. Its `updatedAt` cannot tell: a live
      // session is saved every few seconds.
      const failedWith = retry?.selections.get(id)
      const current = failedWith === undefined ? undefined : await readSelection(id)
      if (current !== undefined && current !== failedWith) {
        stale = true
        return { ok: false as const, error: 'session_not_found' }
      }
      const result = await switchOne(bot, id, background, options)
        .catch(() => ({ ok: false as const, error: 'switch_failed' }))
      synced ||= result.ok
      if (!result.ok && result.error !== 'session_not_found') {
        selections.set(id, await readSelection(id))
      }
      return result
    }
    if (bot.chatSessionId && (!retry || retry.home === bot.chatSessionId)) {
      const res = await run(bot.chatSessionId, false)
      if (res.ok) {
        summary.home = res.result.applied
      } else if (res.error !== 'session_not_found') {
        summary.home = 'failed'
      }
    }

    let failures: Set<string> | null = new Set()
    const labels = new Map<string, string>()
    if (options.syncGroups !== false && (!retry?.groups || retry.groups.size > 0)) {
      try {
        const sessions = groupSessions(runtime, botId)
        for (const [sessionId, label] of sessions) {
          if (retry?.groups && !retry.groups.has(sessionId)) {
            continue
          }
          const res = await run(sessionId, true)
          if (res.ok) {
            if (res.result.applied !== 'unchanged') {
              summary.groupSessionsSwitched++
            }
          } else if (res.error !== 'session_not_found') {
            failures.add(sessionId)
            labels.set(sessionId, label)
            summary.groupSessionsFailed++
          }
        }
      } catch {
        // A failed discovery is unknown, not zero groups. Keep a previous retry's narrower scope.
        failures = retry?.groups ?? null
        summary.groupLookupFailed = true
      }
    }
    if (summary.home === 'failed' || summary.groupSessionsFailed || summary.groupLookupFailed) {
      const warning: BotModelSyncWarning = {
        retryId: randomUUID(),
        homeFailed: summary.home === 'failed',
        groupFailures: summary.groupSessionsFailed,
        lookupFailed: Boolean(summary.groupLookupFailed)
      }
      const batch: PendingSync = {
        batchId: warning.retryId, selections, version: botVersion, groups: failures,
        home: warning.homeFailed ? bot.chatSessionId ?? undefined : undefined,
        options: { ...options, routingReason: undefined }
      }
      choices.set(batch.batchId, batch)
      const targets: NonNullable<BotModelSyncWarning['targets']> = []
      if (failures && !warning.lookupFailed) {
        if (batch.home) {
          const retryId = randomUUID()
          choices.set(retryId, { ...batch, groups: new Set() })
          targets.push({ retryId })
        }
        for (const sessionId of failures) {
          const retryId = randomUUID()
          choices.set(retryId, { ...batch, home: undefined, groups: new Set([sessionId]) })
          targets.push({ retryId, room: labels.get(sessionId) })
        }
      }
      pending.set(botId, choices)
      summary.warning = warning
      summary.ownerWarning = targets.length ? { ...warning, targets } : warning
      // Do not broadcast session identifiers, provider errors or routing reasons to clients.
      try {
        runtime.notifyBotsChanged?.({ kinds: ['bot'], botIds: [bot.id], modelSyncWarning: summary.ownerWarning })
      } catch {
        // The settings are already committed. A closing window must not suppress the RPC result or audit.
        console.warn('[bots] Could not deliver the model sync warning to the desktop.')
      }
    } else if (stale && !synced) {
      throw new Error('The session changed after the model sync request.')
    }
    return summary
  })
}

// Self-ownership fast path for `bots.shared.memory.forget` and `bots.shared.memory.undo`:
// An employee in a non-approval, owner-acting turn may directly remove or undo a shared memory line
// that it wrote itself (preserving BotMemoryHistory + governance audit rollback). Touching any
// owner-written or another employee's line returns `null` so callers route through `shared_memory.edit`.
import { parseBotMemoryFacts } from '../../../../shared/bot-memory-lines'
import { ZTC_SHARED_MEMORY_BOT_ID } from '../../../../shared/ztc-bots/ztc-shared-bot-contract'
import { botTurnFor } from '../../../bots/bot-turn-for'
import { syncSharedBrainDerivedMemoryIndex } from '../../../bots/memory-index/shared-memory-derived-index'
import {
  isLocalHumanCliCaller,
  resolveCallerBotFromRpc
} from '../../../bots/pelago-org/pelago-governance-runtime-auth'
import { resolveBotForZtcEventSession } from '../../../bots/ztc-events/ztc-event-producers'
import {
  ensureZtcSharedBotFolder,
  readZtcSharedSnapshot,
  serializedZtcSharedMemoryOp
} from '../../../bots/ztc-shared/ztc-shared-bot-store'
import { readZtcSharedDefaults } from '../../../bots/ztc-shared/ztc-shared-defaults-and-skills'
import { InvalidArgumentError, type RpcContext } from '../core'
import { isPairedBrowserCaller } from './bots-caller-gates'
import {
  auditBotSharedMemoryAction,
  boundedBeforeSharedMemoryJson
} from './ztc-bots-shared-memory-audit'

export async function finalizeSharedMemoryMutation(args: {
  runtime: RpcContext['runtime']
  gate: Parameters<typeof auditBotSharedMemoryAction>[1]
  action: 'shared_memory.edit' | 'shared_memory.undo'
  summary: string
  reason?: string
  beforeJson: string | null
  afterPayload: Record<string, unknown>
}): Promise<void> {
  const afterSnap = await readZtcSharedSnapshot().catch(() => null)
  await auditBotSharedMemoryAction(
    args.runtime,
    args.gate,
    args.action,
    args.summary,
    args.reason,
    args.beforeJson,
    JSON.stringify({ ...args.afterPayload, ...(afterSnap ? { memory: afterSnap.memory } : {}) })
  )
  args.runtime.notifyBotsChanged({ kinds: ['settings'] })
  void syncSharedBrainDerivedMemoryIndex().catch(() => undefined)
}

type VerifiedSelfCaller = {
  callerBot: NonNullable<ReturnType<typeof resolveCallerBotFromRpc>['callerBot']>
  verifiedSessionId: string
}

function normalizeFactKey(raw: string): string {
  const parsed = parseBotMemoryFacts(`- ${raw.trim().replace(/^[-*]\s+/, '')}`)[0]
  return parsed ? parsed.text.replace(/\s+/g, ' ').trim() : ''
}

async function resolveSelfSharedMemoryCaller(
  context: RpcContext,
  params: { callerSessionId?: string; botToken?: string; botId?: string }
): Promise<VerifiedSelfCaller | null> {
  if (!context.caller || Boolean(context.plugin) || isPairedBrowserCaller(context)) {
    return null
  }
  const resolved = resolveCallerBotFromRpc(context, params)
  if (!resolved.isAgent || isLocalHumanCliCaller(context, params, resolved)) {
    return null
  }
  const { callerBot, verifiedSessionId } = resolved
  if (!callerBot || !verifiedSessionId) {
    return null
  }
  if (callerBot.paused) {
    throw new InvalidArgumentError('Paused company employees cannot modify shared memory.')
  }
  if (
    context.runtime.lookAround?.botOfLook?.(verifiedSessionId) ||
    context.runtime.lookAround?.botOfTidyUp?.(verifiedSessionId)
  ) {
    throw new InvalidArgumentError(
      'Shared memory changes are unavailable during read-only look-around or reply-only runs.'
    )
  }
  const turnFor = await botTurnFor(context.runtime, verifiedSessionId, { verifiedSessionId })
  if (turnFor !== 'owner') {
    return null
  }
  const defaults = await readZtcSharedDefaults()
  if (defaults.governancePolicy === 'approval') {
    return null
  }
  if (params.botId && params.botId !== callerBot.id) {
    return null
  }
  return { callerBot, verifiedSessionId }
}

/**
 * Deletes `params.fact` directly when every matching line in `_shared/MEMORY.md` was authored by
 * the calling bot itself. Returns `null` when the fact is not self-authored (or in approval mode),
 * so the caller falls through to `authorizePelagoGovernance('shared_memory.edit')`.
 */
export async function trySelfForgetSharedMemoryFact(
  context: RpcContext,
  params: { fact: string; botId?: string; reason?: string; callerSessionId?: string; botToken?: string }
): Promise<{ forgot: boolean } | null> {
  const self = await resolveSelfSharedMemoryCaller(context, params)
  if (!self) {
    return null
  }
  const wantedKey = normalizeFactKey(params.fact)
  if (!wantedKey) {
    return null
  }
  context.runtime.bots.assertEnabled()
  return serializedZtcSharedMemoryOp(async () => {
    const beforeSnap = await readZtcSharedSnapshot()
    const matched = parseBotMemoryFacts(beforeSnap.memory).filter(
      (entry) => entry.text.replace(/\s+/g, ' ').trim() === wantedKey
    )
    const allSelfAuthored =
      matched.length > 0 &&
      matched.every((entry) => entry.source !== null && entry.source === self.callerBot.name)
    if (!allSelfAuthored) {
      return null
    }
    const folder = await ensureZtcSharedBotFolder()
    const forgot = await context.runtime.bots.memory.forget(
      ZTC_SHARED_MEMORY_BOT_ID,
      folder,
      params.fact,
      { kind: 'bot', sessionId: self.verifiedSessionId }
    )
    if (forgot) {
      await context.runtime.pelagoArtifacts
        .unlinkMemoryProvenance('shared', matched[0]!.text)
        .catch(() => false)
      const afterSnap = await readZtcSharedSnapshot().catch(() => null)
      await auditBotSharedMemoryAction(
        context.runtime,
        {
          verdict: 'allow',
          actorKind: 'bot',
          actorBot: self.callerBot,
          authorizedByBotId: null,
          delegationId: null
        },
        'shared_memory.edit',
        `Forgot own shared memory fact: ${params.fact.slice(0, 100)}`,
        params.reason,
        boundedBeforeSharedMemoryJson(beforeSnap.memory),
        JSON.stringify({ forgot, ...(afterSnap ? { memory: afterSnap.memory } : {}) })
      )
      context.runtime.notifyBotsChanged({ kinds: ['settings'] })
      void syncSharedBrainDerivedMemoryIndex().catch(() => undefined)
    }
    return { forgot }
  })
}

/**
 * Undoes a shared memory history entry directly when the entry was authored by the calling bot
 * and every added/removed line in that entry belongs to that bot. Otherwise returns `null` so
 * the caller routes through `authorizePelagoGovernance('shared_memory.undo')`.
 */
export async function trySelfUndoSharedMemory(
  context: RpcContext,
  params: { id: string; reason?: string; callerSessionId?: string; botToken?: string }
): Promise<{ undone: boolean } | null> {
  const self = await resolveSelfSharedMemoryCaller(context, params)
  if (!self) {
    return null
  }
  context.runtime.bots.assertEnabled()
  return serializedZtcSharedMemoryOp(async () => {
    const rows = await context.runtime.bots.memory.history(ZTC_SHARED_MEMORY_BOT_ID)
    const entry = rows.find((row) => row.id === params.id)
    if (!entry || !entry.undoable || entry.by.kind !== 'bot') {
      return null
    }
    const entryBot = resolveBotForZtcEventSession(
      context.runtime,
      entry.by.sessionId,
      context.pairedDeviceId
    )
    if (!entryBot || entryBot.id !== self.callerBot.id) {
      return null
    }
    const touchedLines = [...entry.change.added, ...entry.change.removed].map((item) => item.line)
    const touchedFacts = touchedLines.flatMap((line) => parseBotMemoryFacts(line))
    if (
      touchedLines.length === 0 ||
      touchedFacts.length !== touchedLines.length ||
      !touchedFacts.every((fact) => fact.source !== null && fact.source === self.callerBot.name)
    ) {
      return null
    }
    const beforeSnap = await readZtcSharedSnapshot()
    const beforeFacts = parseBotMemoryFacts(beforeSnap.memory).map((f) => f.text)
    const folder = await ensureZtcSharedBotFolder()
    const undone = await context.runtime.bots.memory.undo(
      ZTC_SHARED_MEMORY_BOT_ID,
      folder,
      params.id
    )
    if (undone) {
      const afterSnap = await readZtcSharedSnapshot().catch(() => null)
      if (afterSnap) {
        const afterSet = new Set(parseBotMemoryFacts(afterSnap.memory).map((f) => f.text))
        const removedFacts = beforeFacts.filter((text) => !afterSet.has(text))
        await Promise.all(
          removedFacts.map((text) =>
            context.runtime.pelagoArtifacts
              .unlinkMemoryProvenance('shared', text)
              .catch(() => false)
          )
        )
      }
      await auditBotSharedMemoryAction(
        context.runtime,
        {
          verdict: 'allow',
          actorKind: 'bot',
          actorBot: self.callerBot,
          authorizedByBotId: null,
          delegationId: null
        },
        'shared_memory.undo',
        `Undid own shared memory history entry ${params.id}`,
        params.reason,
        boundedBeforeSharedMemoryJson(beforeSnap.memory, { id: params.id }),
        JSON.stringify({ undone, ...(afterSnap ? { memory: afterSnap.memory } : {}) })
      )
      context.runtime.notifyBotsChanged({ kinds: ['settings'] })
      void syncSharedBrainDerivedMemoryIndex().catch(() => undefined)
    }
    return { undone }
  })
}

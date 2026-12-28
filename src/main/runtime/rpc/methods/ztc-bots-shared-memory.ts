// Governed RPC methods for `~/.orca/bots/_shared/MEMORY.md` (`bots.shared.memory.*`).
import { parseBotMemoryFacts } from '../../../../shared/bot-memory-lines'
import {
  ZTC_SHARED_MEMORY_BOT_ID, ZtcSharedEmptyParams, ZtcSharedMemoryAddParams,
  ZtcSharedMemoryEditParams, ZtcSharedMemoryForgetParams, ZtcSharedMemorySearchParams,
  ZtcSharedMemoryUndoParams
} from '../../../../shared/ztc-bots/ztc-shared-bot-contract'
import { botOfCaller } from '../../../bots/bot-of-caller'
import {
  authorizePelagoGovernance, isLocalHumanCliCaller, resolveCallerBotFromRpc
} from '../../../bots/pelago-org/pelago-governance-runtime-auth'
import { assertNoSecretsInStagedWrite } from '../../../bots/pelago-org/pelago-subordinate-fs-safe'
import {
  addZtcSharedMemoryFact, editZtcSharedMemoryFact, ensureZtcSharedBotFolder,
  readZtcSharedSnapshot, searchZtcSharedMemory, serializedZtcSharedMemoryOp,
  ZtcSharedMemoryFactConflictError
} from '../../../bots/ztc-shared/ztc-shared-bot-store'
import {
  searchSharedBrainDerivedMemory,
  syncSharedBrainDerivedMemoryIndex
} from '../../../bots/memory-index/shared-memory-derived-index'
import { defineMethod, InvalidArgumentError } from '../core'
import {
  auditBotSharedMemoryAction, boundedBeforeSharedMemoryJson, createSharedMemoryProposal,
  linkSharedMemoryEvidence, validateSharedMemoryEvidence
} from './ztc-bots-shared-memory-audit'

export const ZTC_BOTS_SHARED_MEMORY_METHODS = [
  defineMethod({
    name: 'bots.shared.memory.add',
    permission: 'workspace',
    params: ZtcSharedMemoryAddParams,
    handler: async (params, context) => {
      context.runtime.bots.assertEnabled()
      const resolved = resolveCallerBotFromRpc(context, params)
      const isHumanCli = isLocalHumanCliCaller(context, params, resolved)
      if (resolved.isAgent && !isHumanCli && !resolved.callerBot) {
        throw new InvalidArgumentError(
          'Only the desktop owner, local CLI, or a verified Pelago bot can add shared memory facts.'
        )
      }
      const gate = await authorizePelagoGovernance(context, params, {
        action: 'shared_memory.edit'
      })
      await assertNoSecretsInStagedWrite(params.text, '_shared/MEMORY.md')
      const callerBot =
        gate.actorKind === 'bot'
          ? gate.actorBot
          : params.botId
            ? (context.runtime.bots.list().find((entry) => entry.id === params.botId) ?? null)
            : botOfCaller(context.runtime, params.callerSessionId, context.pairedDeviceId)
      const isBot =
        gate.actorKind === 'bot' || (callerBot !== null && Boolean(params.callerSessionId))

      if (params.evidence) {
        try {
          await validateSharedMemoryEvidence(context.runtime, gate, params.evidence)
        } catch (err) {
          throw new InvalidArgumentError(err instanceof Error ? err.message : String(err))
        }
      }

      if (gate.verdict === 'propose') {
        const proposal = await createSharedMemoryProposal(
          context.runtime, gate, 'shared_memory.edit',
          `Add shared memory fact: ${params.text.slice(0, 100)}`, params.reason,
          { op: 'add', text: params.text, sourceLabel: gate.actorBot.name, ...(params.evidence ? { evidence: params.evidence } : {}) }
        )
        return { alreadyInMemory: false, line: '', pendingApproval: true, proposal }
      }

      return serializedZtcSharedMemoryOp(async () => {
        const beforeSnap = gate.actorKind === 'bot' ? await readZtcSharedSnapshot() : null
        const result = await addZtcSharedMemoryFact(context.runtime.bots.memory, {
          text: params.text,
          sourceLabel: isBot && callerBot ? callerBot.name : undefined,
          by: isBot && resolved.verifiedSessionId ? { kind: 'bot', sessionId: resolved.verifiedSessionId } : { kind: 'owner' }
        })
        const linkedProvenance = params.evidence
          ? await linkSharedMemoryEvidence(context.runtime, result.line, params.text, params.evidence)
          : undefined
        if (!result.alreadyInMemory) {
          const afterSnap = await readZtcSharedSnapshot().catch(() => null)
          await auditBotSharedMemoryAction(
            context.runtime, gate, 'shared_memory.edit',
            `Added shared memory fact: ${params.text.slice(0, 100)}`, params.reason,
            boundedBeforeSharedMemoryJson(beforeSnap?.memory),
            JSON.stringify({ text: params.text, ...result, ...(afterSnap ? { memory: afterSnap.memory } : {}), ...(linkedProvenance ? { provenance: linkedProvenance } : {}) })
          )
          context.runtime.notifyBotsChanged({ kinds: ['settings'] })
          void syncSharedBrainDerivedMemoryIndex().catch(() => undefined)
        }
        return result
      })
    }
  }),
  defineMethod({
    name: 'bots.shared.memory.edit',
    permission: 'workspace',
    params: ZtcSharedMemoryEditParams,
    handler: async (params, context) => {
      const gate = await authorizePelagoGovernance(context, params, {
        action: 'shared_memory.edit'
      })
      if (params.fact === undefined && params.text.trim() === '') {
        throw new InvalidArgumentError('Missing text')
      }
      if (params.text.trim()) {
        await assertNoSecretsInStagedWrite(params.text, '_shared/MEMORY.md')
      }
      const summary = params.fact
        ? `Edit shared memory fact: ${params.fact.slice(0, 100)}`
        : `Add shared memory fact: ${params.text.slice(0, 100)}`
      if (gate.verdict === 'propose') {
        const proposal = await createSharedMemoryProposal(
          context.runtime,
          gate,
          'shared_memory.edit',
          summary,
          params.reason,
          { op: 'edit', fact: params.fact, text: params.text }
        )
        return { pendingApproval: true, proposal }
      }
      context.runtime.bots.assertEnabled()
      return serializedZtcSharedMemoryOp(async () => {
        const beforeSnap = gate.actorKind === 'bot' ? await readZtcSharedSnapshot() : null
        let result: { alreadyInMemory?: boolean }
        try {
          result = await editZtcSharedMemoryFact(context.runtime.bots.memory, {
            fact: params.fact,
            text: params.text
          })
        } catch (err) {
          if (err instanceof ZtcSharedMemoryFactConflictError) {
            return { ok: false as const, conflict: true as const, reason: 'fact_missing_or_changed' as const }
          }
          throw err
        }
        if (params.fact !== undefined && params.fact.trim() !== params.text.trim()) {
          await context.runtime.pelagoArtifacts
            .unlinkMemoryProvenance('shared', params.fact)
            .catch(() => false)
        }
        if (!result.alreadyInMemory) {
          const afterSnap = await readZtcSharedSnapshot().catch(() => null)
          await auditBotSharedMemoryAction(
            context.runtime,
            gate,
            'shared_memory.edit',
            summary,
            params.reason,
            boundedBeforeSharedMemoryJson(beforeSnap?.memory),
            JSON.stringify({
              text: params.text,
              ...result,
              ...(afterSnap ? { memory: afterSnap.memory } : {})
            })
          )
          context.runtime.notifyBotsChanged({ kinds: ['settings'] })
          void syncSharedBrainDerivedMemoryIndex().catch(() => undefined)
        }
        return { ok: true as const, ...result }
      })
    }
  }),
  defineMethod({
    name: 'bots.shared.memory.forget',
    permission: 'workspace',
    params: ZtcSharedMemoryForgetParams,
    handler: async (params, context) => {
      const gate = await authorizePelagoGovernance(context, params, {
        action: 'shared_memory.edit'
      })
      if (gate.verdict === 'propose') {
        const proposal = await createSharedMemoryProposal(
          context.runtime,
          gate,
          'shared_memory.edit',
          `Forget shared memory fact: ${params.fact.slice(0, 120)}`,
          params.reason,
          { op: 'forget', fact: params.fact }
        )
        return { forgot: false, pendingApproval: true, proposal }
      }
      context.runtime.bots.assertEnabled()
      const resolved = resolveCallerBotFromRpc(context, params)
      return serializedZtcSharedMemoryOp(async () => {
        const beforeSnap = gate.actorKind === 'bot' ? await readZtcSharedSnapshot() : null
        const folder = await ensureZtcSharedBotFolder()
        const by =
          gate.actorKind === 'bot' && resolved.verifiedSessionId
            ? { kind: 'bot' as const, sessionId: resolved.verifiedSessionId }
            : { kind: 'owner' as const }
        const forgot = await context.runtime.bots.memory.forget(
          ZTC_SHARED_MEMORY_BOT_ID,
          folder,
          params.fact,
          by
        )
        if (forgot) {
          const canonicalFact =
            parseBotMemoryFacts(`- ${params.fact.trim().replace(/^[-*]\s+/, '')}`)[0]?.text ??
            params.fact
          await context.runtime.pelagoArtifacts
            .unlinkMemoryProvenance('shared', canonicalFact)
            .catch(() => false)
        }
        if (forgot) {
          const afterSnap = await readZtcSharedSnapshot().catch(() => null)
          await auditBotSharedMemoryAction(
            context.runtime, gate, 'shared_memory.edit',
            `Forgot shared memory fact: ${params.fact.slice(0, 100)}`, params.reason,
            boundedBeforeSharedMemoryJson(beforeSnap?.memory),
            JSON.stringify({ forgot, ...(afterSnap ? { memory: afterSnap.memory } : {}) })
          )
          context.runtime.notifyBotsChanged({ kinds: ['settings'] })
          void syncSharedBrainDerivedMemoryIndex().catch(() => undefined)
        }
        return { forgot }
      })
    }
  }),
  defineMethod({
    name: 'bots.shared.memory.history',
    permission: 'workspace',
    params: ZtcSharedEmptyParams,
    handler: async (_params, context) => {
      context.runtime.bots.assertEnabled()
      return { rows: await context.runtime.bots.memory.history(ZTC_SHARED_MEMORY_BOT_ID) }
    }
  }),
  defineMethod({
    name: 'bots.shared.memory.undo',
    permission: 'workspace',
    params: ZtcSharedMemoryUndoParams,
    handler: async (params, context) => {
      const gate = await authorizePelagoGovernance(context, params, {
        action: 'shared_memory.undo'
      })
      if (gate.verdict === 'propose') {
        const proposal = await createSharedMemoryProposal(
          context.runtime,
          gate,
          'shared_memory.undo',
          `Undo shared memory history entry ${params.id}`,
          params.reason,
          { id: params.id }
        )
        return { undone: false, pendingApproval: true, proposal }
      }
      context.runtime.bots.assertEnabled()
      return serializedZtcSharedMemoryOp(async () => {
        const beforeSnap = await readZtcSharedSnapshot()
        const beforeFacts = parseBotMemoryFacts(beforeSnap.memory).map((f) => f.text)
        const folder = await ensureZtcSharedBotFolder()
        const undone = await context.runtime.bots.memory.undo(
          ZTC_SHARED_MEMORY_BOT_ID,
          folder,
          params.id
        )
        if (undone) {
          const afterSet = new Set(
            parseBotMemoryFacts((await readZtcSharedSnapshot()).memory).map((f) => f.text)
          )
          const removedFacts = beforeFacts.filter((text) => !afterSet.has(text))
          await Promise.all(
            removedFacts.map((text) =>
              context.runtime.pelagoArtifacts
                .unlinkMemoryProvenance('shared', text)
                .catch(() => false)
            )
          )
        }
        if (undone) {
          const afterSnap = await readZtcSharedSnapshot().catch(() => null)
          await auditBotSharedMemoryAction(
            context.runtime, gate, 'shared_memory.undo',
            `Undid shared memory history entry ${params.id}`, params.reason,
            boundedBeforeSharedMemoryJson(beforeSnap.memory, { id: params.id }),
            JSON.stringify({ undone, ...(afterSnap ? { memory: afterSnap.memory } : {}) })
          )
          context.runtime.notifyBotsChanged({ kinds: ['settings'] })
          void syncSharedBrainDerivedMemoryIndex().catch(() => undefined)
        }
        return { undone }
      })
    }
  }),
  defineMethod({
    name: 'bots.shared.memory.search',
    permission: 'workspace',
    params: ZtcSharedMemorySearchParams,
    handler: async (params) => {
      const [matches, semanticPreview] = await Promise.all([
        searchZtcSharedMemory(params.query),
        searchSharedBrainDerivedMemory(params.query, { dryRun: params.dryRun, limit: params.limit, orderBy: params.orderBy }).catch(() => null)
      ])
      return { matches, ...(semanticPreview ? { semanticPreview } : {}) }
    }
  })
] as const

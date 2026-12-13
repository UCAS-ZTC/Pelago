// Governed RPC methods for `~/.orca/bots/_shared/MEMORY.md` (`bots.shared.memory.*`).
import { parseBotMemoryFacts } from '../../../../shared/bot-memory-lines'
import {
  ZTC_SHARED_MEMORY_BOT_ID,
  ZtcSharedEmptyParams,
  ZtcSharedMemoryAddParams,
  ZtcSharedMemoryEditParams,
  ZtcSharedMemoryForgetParams,
  ZtcSharedMemorySearchParams,
  ZtcSharedMemoryUndoParams
} from '../../../../shared/ztc-bots/ztc-shared-bot-contract'
import { botOfCaller } from '../../../bots/bot-of-caller'
import {
  authorizePelagoGovernance,
  isLocalHumanCliCaller,
  resolveCallerBotFromRpc
} from '../../../bots/pelago-org/pelago-governance-runtime-auth'
import {
  addZtcSharedMemoryFact,
  editZtcSharedMemoryFact,
  ensureZtcSharedBotFolder,
  readZtcSharedSnapshot,
  searchZtcSharedMemory
} from '../../../bots/ztc-shared/ztc-shared-bot-store'
import { defineMethod, InvalidArgumentError } from '../core'
import {
  auditBotSharedMemoryAction,
  createSharedMemoryProposal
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
      const callerBot =
        gate.actorKind === 'bot'
          ? gate.actorBot
          : params.botId
            ? (context.runtime.bots.list().find((entry) => entry.id === params.botId) ?? null)
            : botOfCaller(context.runtime, params.callerSessionId, context.pairedDeviceId)
      const isBot =
        gate.actorKind === 'bot' || (callerBot !== null && Boolean(params.callerSessionId))

      if (params.evidence) {
        const artifact = await context.runtime.pelagoArtifacts.get(
          params.evidence.artifactId,
          false
        )
        if (!artifact) {
          throw new InvalidArgumentError(
            `Verified artifact not found or expired: ${params.evidence.artifactId}`
          )
        }
        if (gate.actorKind === 'bot' && artifact.producerBotId !== gate.actorBot.id) {
          throw new InvalidArgumentError(
            'Bots can only attach artifacts they produced as shared memory provenance.'
          )
        }
        if (params.evidence.spanIds && params.evidence.spanIds.length > 0) {
          const validIds = new Set(artifact.spans.map((s) => s.spanId))
          if (params.evidence.spanIds.some((id) => !validIds.has(id))) {
            throw new InvalidArgumentError(
              'Shared memory evidence references an unknown spanId for this artifact.'
            )
          }
        }
      }

      if (gate.verdict === 'propose') {
        const proposal = await createSharedMemoryProposal(
          context.runtime,
          gate,
          'shared_memory.edit',
          `Add shared memory fact: ${params.text.slice(0, 100)}`,
          params.reason,
          {
            op: 'add',
            text: params.text,
            sourceLabel: gate.actorBot.name,
            ...(params.evidence ? { evidence: params.evidence } : {})
          }
        )
        return { alreadyInMemory: false, line: '', pendingApproval: true, proposal }
      }

      const result = await addZtcSharedMemoryFact(context.runtime.bots.memory, {
        text: params.text,
        sourceLabel: isBot && callerBot ? callerBot.name : undefined,
        by:
          isBot && resolved.verifiedSessionId
            ? { kind: 'bot', sessionId: resolved.verifiedSessionId }
            : { kind: 'owner' }
      })
      if (params.evidence) {
        const canonicalFact =
          parseBotMemoryFacts(result.line)[0]?.text ??
          parseBotMemoryFacts(`- ${result.line.trim().replace(/^[-*]\s+/, '')}`)[0]?.text ??
          params.text
        await context.runtime.pelagoArtifacts.linkMemoryProvenance({
          scopeKey: 'shared',
          factText: canonicalFact,
          artifactId: params.evidence.artifactId,
          spanIds: params.evidence.spanIds
        })
      }
      await auditBotSharedMemoryAction(
        context.runtime,
        gate,
        'shared_memory.edit',
        `Added shared memory fact: ${params.text.slice(0, 100)}`,
        params.reason,
        null,
        JSON.stringify({ text: params.text, ...result })
      )
      return result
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
      const result = await editZtcSharedMemoryFact(context.runtime.bots.memory, {
        fact: params.fact,
        text: params.text
      })
      if (params.fact !== undefined && params.fact.trim() !== params.text.trim()) {
        await context.runtime.pelagoArtifacts
          .unlinkMemoryProvenance('shared', params.fact)
          .catch(() => false)
      }
      await auditBotSharedMemoryAction(
        context.runtime,
        gate,
        'shared_memory.edit',
        summary,
        params.reason,
        params.fact !== undefined ? JSON.stringify({ fact: params.fact }) : null,
        JSON.stringify({ text: params.text, ...result })
      )
      return result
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
      const folder = await ensureZtcSharedBotFolder()
      const by =
        gate.actorKind === 'bot' && params.callerSessionId
          ? { kind: 'bot' as const, sessionId: params.callerSessionId }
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
      await auditBotSharedMemoryAction(
        context.runtime,
        gate,
        'shared_memory.edit',
        `Forgot shared memory fact: ${params.fact.slice(0, 100)}`,
        params.reason,
        JSON.stringify({ fact: params.fact }),
        JSON.stringify({ forgot })
      )
      return { forgot }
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
      const beforeFacts = parseBotMemoryFacts((await readZtcSharedSnapshot()).memory).map(
        (f) => f.text
      )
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
      await auditBotSharedMemoryAction(
        context.runtime,
        gate,
        'shared_memory.undo',
        `Undid shared memory history entry ${params.id}`,
        params.reason,
        JSON.stringify({ id: params.id }),
        JSON.stringify({ undone })
      )
      return { undone }
    }
  }),
  defineMethod({
    name: 'bots.shared.memory.search',
    permission: 'workspace',
    params: ZtcSharedMemorySearchParams,
    handler: async (params) => ({ matches: await searchZtcSharedMemory(params.query) })
  })
] as const

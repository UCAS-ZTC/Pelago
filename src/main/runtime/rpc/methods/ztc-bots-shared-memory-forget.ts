// `bots.shared.memory.forget`: takes one fact out of the company's shared memory, or asks the owner to let it.
import {
  ZTC_SHARED_MEMORY_BOT_ID,
  ZtcSharedMemoryForgetParams
} from '../../../../shared/ztc-bots/ztc-shared-bot-contract'
import {
  authorizePelagoGovernance,
  resolveCallerBotFromRpc
} from '../../../bots/pelago-org/pelago-governance-runtime-auth'
import {
  ensureZtcSharedBotFolder,
  readZtcSharedSnapshot,
  serializedZtcSharedMemoryOp
} from '../../../bots/ztc-shared/ztc-shared-bot-store'
import { defineMethod } from '../core'
import { boundedBeforeSharedMemoryJson, createSharedMemoryProposal } from './ztc-bots-shared-memory-audit'
import {
  finalizeSharedMemoryMutation,
  sharedFactToForget,
  trySelfForgetSharedMemoryFact
} from './ztc-bots-shared-memory-self'

export const ZTC_BOTS_SHARED_MEMORY_FORGET_METHOD = defineMethod({
  name: 'bots.shared.memory.forget',
  permission: 'workspace',
  params: ZtcSharedMemoryForgetParams,
  handler: async (params, context) => {
    const selfResult = await trySelfForgetSharedMemoryFact(context, params)
    if (selfResult !== null) {
      return selfResult
    }
    const gate = await authorizePelagoGovernance(context, params, {
      action: 'shared_memory.edit',
      removesSharedMemory: true
    })
    if (gate.verdict === 'propose') {
      const fact = sharedFactToForget((await readZtcSharedSnapshot()).memory, params)
      if (!fact) {
        return { forgot: false }
      }
      // The sheet names the whole line, and approving it forgets that line and no other.
      const proposal = await createSharedMemoryProposal(
        context.runtime,
        gate,
        'shared_memory.edit',
        `Forget shared memory fact: ${fact.raw}`,
        params.reason,
        { op: 'forget', fact: fact.raw, text: fact.raw }
      )
      return { forgot: false, pendingApproval: true, proposal }
    }
    context.runtime.bots.assertEnabled()
    const resolved = resolveCallerBotFromRpc(context, params)
    return serializedZtcSharedMemoryOp(async () => {
      const beforeSnap = await readZtcSharedSnapshot()
      const fact = sharedFactToForget(beforeSnap.memory, params)
      if (!fact) {
        return { forgot: false }
      }
      const folder = await ensureZtcSharedBotFolder()
      const by =
        gate.actorKind === 'bot' && resolved.verifiedSessionId
          ? { kind: 'bot' as const, sessionId: resolved.verifiedSessionId }
          : { kind: 'owner' as const }
      const forgot = await context.runtime.bots.memory.forget(
        ZTC_SHARED_MEMORY_BOT_ID,
        folder,
        fact.raw,
        by
      )
      if (!forgot) {
        return { forgot }
      }
      await context.runtime.pelagoArtifacts
        .unlinkMemoryProvenance('shared', fact.text)
        .catch(() => false)
      await finalizeSharedMemoryMutation({
        runtime: context.runtime,
        gate,
        action: 'shared_memory.edit',
        summary: `Forgot shared memory fact: ${fact.raw.slice(0, 100)}`,
        reason: params.reason,
        beforeJson: gate.actorKind === 'bot' ? boundedBeforeSharedMemoryJson(beforeSnap.memory) : null,
        afterPayload: { forgot }
      })
      return { forgot, fact: fact.raw }
    })
  }
})

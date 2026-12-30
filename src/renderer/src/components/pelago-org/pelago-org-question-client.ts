// Renderer RPC helpers for asking and answering delegation questions.
import type { PelagoDelegationQuestionRecord } from '../../../../shared/ztc-bots/pelago-delegation-question-contract'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import type { PelagoOrgRpcTarget } from './pelago-org-client'

const LOCAL_TARGET: PelagoOrgRpcTarget = { kind: 'local' }

export function answerPelagoDelegationQuestionRpc(
  params: { questionId: string; text: string },
  target: PelagoOrgRpcTarget = LOCAL_TARGET
): Promise<{
  ok: boolean
  taskEnded?: boolean
  question: PelagoDelegationQuestionRecord
  message: string
}> {
  return callRuntimeRpc(target, 'bots.delegation.answer', params)
}

export function askPelagoDelegationQuestionRpc(
  params: { delegationId?: string; questionId?: string; question: string; options?: string[] },
  target: PelagoOrgRpcTarget = LOCAL_TARGET
): Promise<{ ok: boolean; question?: PelagoDelegationQuestionRecord; message: string }> {
  return callRuntimeRpc(target, 'bots.delegation.ask', params)
}

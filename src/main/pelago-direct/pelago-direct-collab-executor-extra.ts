// Executor for `approval_request`, `model_runs`, and `model_stop` native Pelago Direct collab tools.
import {
  PELAGO_MODEL_SUBRUN_STATUSES,
  type PelagoModelSubrunStatus
} from '../../shared/ztc-bots/pelago-model-subrun-types'
import type { addCompanyToolFor } from './pelago-direct-collab-company-tool'
import {
  optBoundedInt,
  optBoundedStr,
  optEnum,
  parseOptionalJsonObject,
  reqBoundedStr
} from './pelago-direct-collab-executor-dev'
import type { PelagoDirectCollabCaller, PelagoDirectCollabServices } from './pelago-direct-collab-types'

export type PelagoDirectExtraCollabToolName =
  | 'approval_request'
  | 'model_runs'
  | 'model_stop'
  | 'a2a_list_peers'
  | 'a2a_delegate'

export async function executeDirectExtraCollabTool(
  name: PelagoDirectExtraCollabToolName,
  args: Record<string, unknown>,
  caller: PelagoDirectCollabCaller,
  ctx: {
    services: PelagoDirectCollabServices
    interactionMode?: string
    secrets?: readonly string[]
    pinnedA2aAnchor?: string | null
    signal?: AbortSignal
    onNotice?: Parameters<typeof addCompanyToolFor>[2]['onNotice']
  }
): Promise<{ result: Record<string, unknown>; untrustedSourceLabel?: string }> {
  if (name === 'approval_request') {
    if (!ctx.services.requestMatterApproval) {
      throw new Error('Matter approval requests are unavailable in this session.')
    }
    const kind = optEnum(args, 'kind', ['skip-step', 'use-tool'] as const)
    if (!kind) {
      throw new Error('Argument "kind" must be "skip-step" or "use-tool".')
    }
    const result = await ctx.services.requestMatterApproval(caller, {
      kind,
      what: reqBoundedStr(args, 'what', 200),
      why: reqBoundedStr(args, 'why', 400),
      signal: ctx.signal,
      onNotice: ctx.onNotice
    })
    return { result }
  }
  if (name === 'model_runs') {
    if (!ctx.services.listModelSubruns) {
      throw new Error('Model subtask listing is unavailable in this session.')
    }
    const result = await ctx.services.listModelSubruns(caller, {
      id: optBoundedStr(args, 'id', 120),
      status: optEnum<PelagoModelSubrunStatus>(args, 'status', PELAGO_MODEL_SUBRUN_STATUSES),
      limit: optBoundedInt(args, 'limit', 1, 50)
    })
    return { result, untrustedSourceLabel: 'Model subtask output' }
  }
  if (name === 'a2a_list_peers') {
    if (!ctx.services.listA2aPeers) {
      throw new Error('Cross-team A2A service is unavailable in this session.')
    }
    return ctx.services.listA2aPeers(
      caller,
      {
        refreshPeerId: optBoundedStr(args, 'refresh_peer_id', 120),
        interactionMode: ctx.interactionMode,
        secrets: ctx.secrets
      },
      ctx.signal
    )
  }
  if (name === 'a2a_delegate') {
    if (!ctx.services.delegateA2a) {
      throw new Error('Cross-team A2A service is unavailable in this session.')
    }
    return ctx.services.delegateA2a(
      caller,
      {
        peerId: reqBoundedStr(args, 'peer_id', 120),
        prompt: reqBoundedStr(args, 'prompt', 16_000),
        skillId: optBoundedStr(args, 'skill_id', 120),
        context: parseOptionalJsonObject(args.context_json, 'context_json'),
        timeoutSeconds: optBoundedInt(args, 'timeout_seconds', 5, 180),
        secrets: ctx.secrets,
        expectedToctouAnchor: ctx.pinnedA2aAnchor
      },
      ctx.signal
    )
  }
  if (!ctx.services.stopModelSubrun) {
    throw new Error('Model subtask stop is unavailable in this session.')
  }
  const result = await ctx.services.stopModelSubrun(caller, {
    id: reqBoundedStr(args, 'id', 120)
  })
  return { result }
}

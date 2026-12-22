// Fail-closed desktop/paired-owner RPC method for generating AI Executive Operating Briefings & 0-token snapshots.
import {
  PelagoDigestGenerateParams,
  PelagoDigestStatusParams
} from '../../../../shared/ztc-bots/pelago-operating-digest-rpc'
import { generatePelagoOperatingDigestOnHost } from '../../../bots/pelago-org/pelago-operating-digest-service'
import { getContextBotCliAuth } from '../server/bot-cli-auth-tokens'
import { isAgentRpcCaller } from '../callers/rpc-caller-identity'
import { defineMethod, InvalidArgumentError, type RpcContext } from '../core'

function requireDigestOwner(context: RpcContext): void {
  if (
    !context.caller ||
    context.plugin ||
    getContextBotCliAuth(context) !== null ||
    isAgentRpcCaller(context.caller) ||
    context.callerScope?.kind === 'mobile' ||
    (context.callerScope?.kind === 'runtime-paired' && context.callerScope.browser === true)
  ) {
    throw new InvalidArgumentError('Only the desktop owner can generate host operating digests.')
  }
}

export const PELAGO_DIGEST_METHODS = [
  defineMethod({
    name: 'pelago.digest.generate',
    permission: 'workspace',
    params: PelagoDigestGenerateParams,
    handler: async (params, context) => {
      requireDigestOwner(context)
      return generatePelagoOperatingDigestOnHost(context.runtime, {
        period: params.period,
        ...(params.mode !== undefined ? { mode: params.mode } : {}),
        ...(params.locale !== undefined ? { locale: params.locale } : {}),
        ...(params.pinned !== undefined ? { pinned: params.pinned } : {}),
        ...(params.preserveSpan !== undefined ? { preserveSpan: params.preserveSpan } : {}),
        ...(params.upsertCard !== undefined ? { upsertCard: params.upsertCard } : {})
      })
    }
  }),
  defineMethod({
    name: 'pelago.digest.status',
    permission: 'workspace',
    params: PelagoDigestStatusParams,
    handler: async (_params, context) => {
      requireDigestOwner(context)
      return context.runtime.pelagoDesktopBriefing.getStatus()
    }
  })
] as const

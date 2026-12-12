// Owner-only desktop RPC methods for Pelago Phase 3 A2A Cross-Team Interoperability (`pelago.a2a.*`).
import { redactSecretLike } from '../../../../shared/crash-reporting/crash-report-redaction'
import {
  PelagoA2aPeerIdParams,
  PelagoA2aPeerSendParams,
  PelagoA2aPeerUpsertParams,
  PelagoA2aServerConfigureParams,
  PelagoA2aStatusParams,
  PelagoA2aTokenCreateParams,
  PelagoA2aTokenRevokeParams
} from '../../../../shared/pelago-a2a/pelago-a2a-schemas'
import {
  LastGoodHandEditedError,
  LastGoodUnreadableError
} from '../../../model-fabric/lastgood-json-file'
import { defineMethod, InvalidArgumentError, type RpcContext } from '../core'

const OWNER_REFUSAL =
  'Only the desktop owner can configure A2A cross-team endpoints, tokens, or external peers.'
const PATH_LIKE_RE =
  /(?:\\\\[^\\\s"'`]+\\[^\s"'`]+|[A-Za-z]:[\\/][^\s"'`]+|\/(?:Users|home|root|var|etc|tmp|opt|private|mnt|Volumes|Library)\/[^\s"'`]+)/gi
const URL_CRED_OR_QUERY_RE =
  /\b(https?|wss?):\/\/(?:[^/\s@]+@)?([^/\s?#]+(?:\/[^\s?#]*)?)(\?[^\s#]*)?/gi

function requireA2aOwner(context: RpcContext): void {
  const isOwnerDesktop =
    context.caller?.kind === 'desktop' &&
    !context.plugin &&
    context.pairedDeviceId === undefined &&
    (!context.callerScope || context.callerScope.kind === 'owner')
  if (!isOwnerDesktop) {
    throw new InvalidArgumentError(OWNER_REFUSAL)
  }
}

function mapA2aError(error: unknown): never {
  if (error instanceof InvalidArgumentError) {
    throw error
  }
  if (error instanceof LastGoodHandEditedError) {
    throw new InvalidArgumentError(
      'Pelago A2A config contains invalid hand-edited JSON; fix or remove it to proceed.'
    )
  }
  if (error instanceof LastGoodUnreadableError) {
    throw new InvalidArgumentError('Pelago A2A config or encrypted vault could not be read.')
  }
  const raw = error instanceof Error ? error.message : 'Pelago A2A operation failed.'
  const withoutUrlSecrets = raw.replace(
    URL_CRED_OR_QUERY_RE,
    (_m, scheme: string, hostPath: string, query?: string) =>
      `${scheme}://${hostPath}${query ? '?[REDACTED]' : ''}`
  )
  const sanitized = redactSecretLike(withoutUrlSecrets)
    .replace(PATH_LIKE_RE, '<path>')
    .slice(0, 300)
  throw new InvalidArgumentError(sanitized || 'Pelago A2A operation failed.')
}

export const PELAGO_A2A_METHODS = [
  defineMethod({
    name: 'pelago.a2a.status',
    permission: 'accounts-admin',
    params: PelagoA2aStatusParams,
    handler: async (_params, context) => {
      requireA2aOwner(context)
      return context.runtime.pelagoA2a.getSnapshot().catch(mapA2aError)
    }
  }),

  defineMethod({
    name: 'pelago.a2a.server.configure',
    permission: 'accounts-admin',
    params: PelagoA2aServerConfigureParams,
    handler: async (params, context) => {
      requireA2aOwner(context)
      return context.runtime.pelagoA2a.configureServer(params).catch(mapA2aError)
    }
  }),

  defineMethod({
    name: 'pelago.a2a.tokens.create',
    permission: 'accounts-admin',
    params: PelagoA2aTokenCreateParams,
    handler: async (params, context) => {
      requireA2aOwner(context)
      return context.runtime.pelagoA2a.createClientToken(params).catch(mapA2aError)
    }
  }),

  defineMethod({
    name: 'pelago.a2a.tokens.revoke',
    permission: 'accounts-admin',
    params: PelagoA2aTokenRevokeParams,
    handler: async (params, context) => {
      requireA2aOwner(context)
      return context.runtime.pelagoA2a.revokeClientToken(params.tokenId).catch(mapA2aError)
    }
  }),

  defineMethod({
    name: 'pelago.a2a.peers.upsert',
    permission: 'accounts-admin',
    params: PelagoA2aPeerUpsertParams,
    handler: async (params, context) => {
      requireA2aOwner(context)
      const peer = await context.runtime.pelagoA2a.upsertPeer(params).catch(mapA2aError)
      return { peer }
    }
  }),

  defineMethod({
    name: 'pelago.a2a.peers.probe',
    permission: 'accounts-admin',
    params: PelagoA2aPeerIdParams,
    handler: async (params, context) => {
      requireA2aOwner(context)
      const peer = await context.runtime.pelagoA2a
        .probePeer(params.peerId, context.signal)
        .catch(mapA2aError)
      return { peer }
    }
  }),

  defineMethod({
    name: 'pelago.a2a.peers.remove',
    permission: 'accounts-admin',
    params: PelagoA2aPeerIdParams,
    handler: async (params, context) => {
      requireA2aOwner(context)
      return context.runtime.pelagoA2a.removePeer(params.peerId).catch(mapA2aError)
    }
  }),

  defineMethod({
    name: 'pelago.a2a.peers.send',
    permission: 'accounts-admin',
    params: PelagoA2aPeerSendParams,
    handler: async (params, context) => {
      requireA2aOwner(context)
      return context.runtime.pelagoA2a
        .sendToPeer({ ...params, signal: context.signal })
        .catch(mapA2aError)
    }
  })
] as const

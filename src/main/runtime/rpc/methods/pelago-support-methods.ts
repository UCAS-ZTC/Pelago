// Desktop-owner-only RPC methods for Pelago Zero-Privilege Self-Defending Support Assistant (W2-06).
import {
  PelagoSupportBuildBundleParams,
  PelagoSupportCreateSessionParams,
  PelagoSupportDestroySessionParams,
  PelagoSupportHealthSnapshotParams,
  PelagoSupportSendMessageParams,
  type SupportDiagnosticBundle,
  type SupportHealthSnapshot,
  type SupportSendMessageResult,
  type SupportSessionInfo
} from '../../../../shared/support/pelago-support-contract'
import { getRuntimeSupportService } from '../../../support/pelago-support-runtime-collectors'
import { defineMethod, InvalidArgumentError, type RpcContext } from '../core'
import { assertHostDesktopOwner } from './bots-caller-gates'

const OWNER_REFUSAL =
  'Only the desktop owner can open, query, or export from the Pelago Troubleshooting Assistant.'

function requireSupportOwner(context: RpcContext): void {
  assertHostDesktopOwner(context, OWNER_REFUSAL)
}

function mapSupportError(error: unknown): never {
  if (error instanceof InvalidArgumentError) {
    throw error
  }
  const message =
    error instanceof Error ? error.message : 'Troubleshooting Assistant request failed.'
  throw new InvalidArgumentError(message.slice(0, 300))
}

export const PELAGO_SUPPORT_METHODS = [
  defineMethod({
    name: 'pelago.support.createSession',
    permission: 'workspace',
    params: PelagoSupportCreateSessionParams,
    handler: async (params, context): Promise<SupportSessionInfo> => {
      requireSupportOwner(context)
      return getRuntimeSupportService(context.runtime).createSession(params.locale ?? 'en')
    }
  }),

  defineMethod({
    name: 'pelago.support.destroySession',
    permission: 'workspace',
    params: PelagoSupportDestroySessionParams,
    handler: async (params, context): Promise<{ destroyed: boolean }> => {
      requireSupportOwner(context)
      return {
        destroyed: getRuntimeSupportService(context.runtime).destroySession(params.sessionId)
      }
    }
  }),

  defineMethod({
    name: 'pelago.support.sendMessage',
    permission: 'workspace',
    params: PelagoSupportSendMessageParams,
    handler: async (params, context): Promise<SupportSendMessageResult> => {
      requireSupportOwner(context)
      return getRuntimeSupportService(context.runtime)
        .sendMessage(params)
        .catch(mapSupportError)
    }
  }),

  defineMethod({
    name: 'pelago.support.healthSnapshot',
    permission: 'workspace',
    params: PelagoSupportHealthSnapshotParams,
    handler: async (params, context): Promise<SupportHealthSnapshot> => {
      requireSupportOwner(context)
      return getRuntimeSupportService(context.runtime)
        .getHealthSnapshot(params.locale ?? 'en')
        .catch(mapSupportError)
    }
  }),

  defineMethod({
    name: 'pelago.support.buildBundle',
    permission: 'workspace',
    params: PelagoSupportBuildBundleParams,
    handler: async (params, context): Promise<SupportDiagnosticBundle> => {
      requireSupportOwner(context)
      return getRuntimeSupportService(context.runtime)
        .buildDiagnosticBundle(params)
        .catch(mapSupportError)
    }
  })
] as const

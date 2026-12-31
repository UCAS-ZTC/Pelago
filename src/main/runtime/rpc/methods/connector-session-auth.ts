// Transport-bound session authorization helpers for `connector.{act,react,reply}`.
import { LOOK_AROUND_REFUSAL } from '../../../bots/bot-look-around-policy'
import { sameSession } from '../../../bots/bot-turn-for'
import type { RpcContext } from '../core'
import { getContextBotCliAuth } from '../server/bot-cli-auth-tokens'
import { assertNonBrowserNonPluginCaller } from './bots-caller-gates'

/**
 * Verifies the caller of `connector.act` / `connector.react` before touching bot state.
 * Rejects browser-paired clients, plugins, missing callers, paired/remote callers, `shared-tool-process`,
 * and any `bot-cli` session whose authenticated `botCliAuth.sessionId` does not match `params.sessionId`.
 */
export function assertConnectorBotSessionCaller(
  sessionId: string,
  context: RpcContext,
  refusal: string,
  onNotBotSession: (message: string) => Error
): void {
  assertNonBrowserNonPluginCaller(context, refusal)
  if (context.pairedDeviceId !== undefined || context.caller?.kind === 'paired-device') {
    throw onNotBotSession(refusal)
  }
  const botCliAuth = getContextBotCliAuth(context)
  if (botCliAuth !== null && botCliAuth.kind !== 'session') {
    throw onNotBotSession(refusal)
  }
  if (botCliAuth?.kind === 'session' && !sameSession(botCliAuth.sessionId, sessionId)) {
    throw onNotBotSession(refusal)
  }
}

/**
 * Verifies the caller of `connector.reply` so a `bot-cli` or `shared-tool-process` caller cannot
 * reply into another bot's conversation or bypass Look-Around read-only enforcement.
 */
export function assertConnectorReplyCaller(
  params: { sessionId: string } | { paneKey: string },
  context: RpcContext
): void {
  assertNonBrowserNonPluginCaller(context, 'not_a_cloud_conversation')
  if (context.pairedDeviceId !== undefined || context.caller?.kind === 'paired-device') {
    throw new Error('not_a_cloud_conversation')
  }
  const botCliAuth = getContextBotCliAuth(context)
  if (botCliAuth !== null && botCliAuth.kind !== 'session') {
    throw new Error('not_a_cloud_conversation')
  }
  if (botCliAuth?.kind === 'session') {
    if (!('sessionId' in params) || !sameSession(botCliAuth.sessionId, params.sessionId)) {
      throw new Error('not_a_cloud_conversation')
    }
    if (context.runtime.lookAround?.botOfLook?.(botCliAuth.sessionId)) {
      throw new Error(LOOK_AROUND_REFUSAL)
    }
  }
}

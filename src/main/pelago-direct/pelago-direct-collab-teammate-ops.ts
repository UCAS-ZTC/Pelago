// In-process native peer messaging (`teammate_send` & `teammate_reply`) + recipient predicate for Pelago Direct.
import {
  formatOrcaSessionAddress,
  isOrcaSessionId
} from '../../shared/agent-session/identity/orca-session-address'
import type { Bot } from '../../shared/bot-types'
import { isBotGroupMemberSession } from '../../shared/bots/bot-group'
import { folderWorkspaceKey } from '../../shared/workspace/identity/workspace-scope'
import { botOfSession } from '../bots/bot-session-tabs'
import {
  buildHandoffDelegationReceipt,
  evaluateTeammateHandoff,
  formatAmbiguousBotTargetError,
  normalizeBotTargetSelector,
  resolveUniqueBotTarget
} from '../bots/pelago-org/pelago-handoff-delegation'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { canonicalOrcaSessionId } from '../runtime/orchestration/addressing/session-lineage/canonical-orca-session-id'
import { registerPelagoDirectRecipientPredicate } from '../runtime/orchestration/mailbox/formatting/message-formatting'
import type { RpcContext } from '../runtime/rpc/core'
import { sendToBot } from '../runtime/rpc/methods/orchestration/messaging/bot-request-send'
import { ORCHESTRATION_REPLY_METHOD } from '../runtime/rpc/methods/orchestration/messaging/reply-method'
import {
  findLatestColleagueReplyId,
  formatTeammateSelfReplyRefusal
} from '../runtime/rpc/methods/orchestration/messaging/reply-self-sent-hint'
import { orchestrationCallerIdentity } from '../runtime/rpc/methods/orchestration/runs/run-scope'
import { collectActiveModelFabricVaultSecrets } from './pelago-direct-model-catalog'
import { scrubDirectToolText } from './pelago-direct-output-sanitizer'
import type { PelagoDirectCollabCaller } from './pelago-direct-collab-types'

/** Registers the live runtime lookup identifying whether a recipient mailbox/bot runs on `pelago-direct`. */
export function registerPelagoDirectRuntimeRecipientPredicate(runtime: OrcaRuntimeService): void {
  registerPelagoDirectRecipientPredicate(({ toHandle, botId }) => {
    try {
      const bots = runtime.bots?.list?.() ?? []
      if (botId) {
        const byId = bots.find((entry) => entry.id === botId)
        if (byId) {
          return byId.agent === 'pelago-direct'
        }
      }
      if (!toHandle) {
        return false
      }
      if (toHandle.startsWith('bot:')) {
        const name = toHandle.slice('bot:'.length).trim().toLowerCase()
        const byName = bots.find((entry) => entry.name.trim().toLowerCase() === name)
        if (byName) {
          return byName.agent === 'pelago-direct'
        }
      }
      const sessionId = toHandle.startsWith('orca_session_id:')
        ? toHandle.slice('orca_session_id:'.length)
        : isOrcaSessionId(toHandle)
          ? toHandle
          : null
      if (!sessionId) {
        return false
      }
      const bySession =
        botOfSession(runtime.bots, sessionId) ??
        bots.find((entry) => entry.chatSessionId === sessionId) ??
        null
      if (bySession) {
        return bySession.agent === 'pelago-direct'
      }
      const canonical = isOrcaSessionId(sessionId) ? canonicalOrcaSessionId(sessionId) : sessionId
      const byCanonical =
        canonical !== sessionId
          ? (botOfSession(runtime.bots, canonical) ??
            bots.find((entry) => entry.chatSessionId === canonical) ??
            null)
          : null
      if (byCanonical) {
        return byCanonical.agent === 'pelago-direct'
      }
      const maybeRecord = (
        runtime as unknown as {
          getAgentSessionRecord?: (id: string) => { provider?: string; agent?: string } | undefined
        }
      ).getAgentSessionRecord?.(sessionId)
      return maybeRecord?.provider === 'pelago-direct' || maybeRecord?.agent === 'pelago-direct'
    } catch {
      return false
    }
  })
}

function buildCollabSessionCaller(caller: PelagoDirectCollabCaller, callerBot: Bot) {
  const fromAddress = isOrcaSessionId(caller.sessionId)
    ? formatOrcaSessionAddress(caller.sessionId)
    : `bot:${callerBot.name}`
  const sessionCaller = isOrcaSessionId(caller.sessionId)
    ? {
        address: fromAddress,
        terminalHandle: null,
        paneKey: null,
        orcaSessionId: caller.sessionId,
        sessionId: caller.sessionId,
        workspaceId: folderWorkspaceKey(callerBot.folderWorkspaceId)
      }
    : undefined
  return { fromAddress, sessionCaller }
}

/** Sends a tracked peer question or handoff directly to another employee in-process. */
export async function sendCollabTeammateMessage(
  runtime: OrcaRuntimeService,
  callerBot: Bot,
  caller: PelagoDirectCollabCaller,
  input: {
    toBot: string
    kind: 'question' | 'handoff'
    body: string
    subject?: string
    newChat?: boolean
  }
): Promise<Record<string, unknown>> {
  const cleanedTarget = normalizeBotTargetSelector(input.toBot)
  const allBots = runtime.bots.list()
  const resolved = resolveUniqueBotTarget(allBots, cleanedTarget)
  if (resolved.kind === 'ambiguous') {
    const departments = (await runtime.pelagoOrg?.listDepartments?.().catch(() => [])) ?? []
    throw new Error(formatAmbiguousBotTargetError(cleanedTarget, resolved.matches, departments))
  }
  if (resolved.kind === 'not_found') {
    throw new Error(`Teammate "${cleanedTarget}" was not found on this host.`)
  }
  const target = resolved.bot
  if (target.paused) {
    throw new Error(`Teammate "${target.name}" is currently paused and cannot accept requests.`)
  }
  if (target.id === callerBot.id && !input.newChat) {
    throw new Error('Cannot send a teammate request to yourself without new_chat: true.')
  }
  let peerHandoffNote: string | undefined
  if (input.kind === 'handoff' && !input.newChat && !isBotGroupMemberSession(caller.sessionId)) {
    const evaluated = await evaluateTeammateHandoff({
      runtime,
      senderBot: callerBot,
      senderSessionId: caller.sessionId,
      senderActsForOwner: true,
      targetBot: target,
      subject: input.subject,
      body: input.body,
      useNativeCollabTools: true
    })
    if (evaluated.kind === 'promoted') {
      return {
        ...buildHandoffDelegationReceipt(evaluated.outcome),
        toBotId: target.id,
        toBotName: target.name,
        kind: input.kind
      }
    }
    peerHandoffNote = evaluated.peerNote ?? undefined
  }
  const secrets = await collectActiveModelFabricVaultSecrets().catch(() => [])
  const body = scrubDirectToolText(input.body, secrets)
  const subject = scrubDirectToolText(
    input.subject?.trim() || body.split(/\r?\n/, 1)[0]?.slice(0, 120) || `Peer ${input.kind}`,
    secrets
  )
  const { fromAddress, sessionCaller } = buildCollabSessionCaller(caller, callerBot)
  const sender = orchestrationCallerIdentity(runtime, {
    handle: fromAddress,
    session: sessionCaller,
    paneKey: null
  })
  const sent = await sendToBot(
    { runtime, orchestrationCaller: sessionCaller } as Parameters<typeof sendToBot>[0],
    {
      from: fromAddress,
      to: `bot:${target.id}`,
      sender,
      routing: { run: undefined },
      params: { type: input.kind, subject, body },
      newChat: input.newChat === true,
      skipHandoffPromotion: true,
      ...(peerHandoffNote ? { peerHandoffNote } : {})
    }
  )
  if (!sent) {
    throw new Error(`Could not deliver teammate request to "${target.name}".`)
  }
  const rec =
    sent.receipt && typeof sent.receipt === 'object'
      ? (sent.receipt as Record<string, unknown>)
      : {}
  const trackingId =
    typeof rec.id === 'string'
      ? rec.id
      : typeof rec.messageId === 'string'
        ? rec.messageId
        : typeof rec.requestId === 'string'
          ? rec.requestId
          : null
  return {
    ok: true,
    toBotId: target.id,
    toBotName: target.name,
    kind: input.kind,
    ...(trackingId ? { trackingId } : {}),
    ...(typeof rec.next === 'string' ? { next: rec.next } : {}),
    ...(Array.isArray(rec.sharedFiles) && rec.sharedFiles.length > 0
      ? { sharedFiles: rec.sharedFiles }
      : {}),
    ...(Array.isArray(rec.skippedSharedFiles) && rec.skippedSharedFiles.length > 0
      ? { skippedSharedFiles: rec.skippedSharedFiles }
      : {}),
    receipt: sent.receipt
  }
}

/** Replies in-process to an incoming teammate orchestration message after verifying mailbox ownership. */
export async function replyCollabTeammateMessage(
  runtime: OrcaRuntimeService,
  callerBot: Bot,
  caller: PelagoDirectCollabCaller,
  input: { messageId: string; body: string }
): Promise<Record<string, unknown>> {
  const messageId = input.messageId.trim()
  if (!messageId) {
    throw new Error('Argument "message_id" must be a non-empty orchestration message ID.')
  }
  const secrets = await collectActiveModelFabricVaultSecrets().catch(() => [])
  const body = scrubDirectToolText(input.body, secrets).trim()
  if (!body) {
    throw new Error('Argument "body" must be non-empty.')
  }
  const db = runtime.getOrchestrationDb()
  const original = db.getMessageById(messageId)
  if (!original) {
    throw new Error(`Message not found: ${messageId}`)
  }
  const { fromAddress, sessionCaller } = buildCollabSessionCaller(caller, callerBot)
  const canonicalSession = isOrcaSessionId(caller.sessionId)
    ? canonicalOrcaSessionId(caller.sessionId)
    : caller.sessionId
  const callerHandles = new Set<string>([
    fromAddress,
    `orca_session_id:${caller.sessionId}`,
    `orca_session_id:${canonicalSession}`,
    ...(callerBot.chatSessionId ? [`orca_session_id:${callerBot.chatSessionId}`] : [])
  ])
  const isCallerHandle = (handle: string): boolean => {
    if (callerHandles.has(handle)) {
      return true
    }
    if (handle.startsWith('orca_session_id:')) {
      const sid = handle.slice('orca_session_id:'.length)
      const ownerBot = botOfSession(runtime.bots, sid)
      if (ownerBot && ownerBot.id === callerBot.id) {
        return true
      }
    }
    return false
  }
  const targetHandle = original.to_handle
  let authorized = isCallerHandle(targetHandle)
  if (!authorized && targetHandle.startsWith('run:')) {
    const runId = targetHandle.slice('run:'.length)
    const sender = orchestrationCallerIdentity(runtime, {
      handle: fromAddress,
      session: sessionCaller,
      paneKey: null
    })
    if (db.getCoordinatedRun(sender, runId) !== undefined) {
      authorized = true
    }
  }
  if (!authorized) {
    const sentByCaller =
      isCallerHandle(original.from_handle) || db.getBotRequest(original.id)?.from_bot_id === callerBot.id
    if (sentByCaller) {
      const replyId = findLatestColleagueReplyId(db, original, {
        isAddressedToCaller: isCallerHandle,
        isSentByCaller: isCallerHandle
      })
      throw new Error(formatTeammateSelfReplyRefusal(messageId, replyId))
    }
    throw new Error(
      `Message "${messageId}" is not addressed to your session; refusing cross-session reply. Use teammate_send to message a teammate directly.`
    )
  }
  const receipt = await ORCHESTRATION_REPLY_METHOD.handler(
    { id: messageId, body, from: fromAddress },
    { runtime, orchestrationCaller: sessionCaller } as RpcContext
  )
  const rec =
    receipt && typeof receipt === 'object' ? (receipt as Record<string, unknown>) : {}
  const replyMsg =
    rec.message && typeof rec.message === 'object'
      ? (rec.message as Record<string, unknown>)
      : {}
  return {
    ok: true,
    inReplyTo: messageId,
    ...(typeof replyMsg.id === 'string' ? { replyMessageId: replyMsg.id } : {}),
    ...(typeof replyMsg.to === 'string' ? { to: replyMsg.to } : {}),
    receipt
  }
}

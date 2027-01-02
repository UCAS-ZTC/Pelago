// Host-side handler for built-in `im_send_file` tool (sandboxed, vault-scrubbed, owner-authorized IM file return).
import { basename } from 'node:path'
import type { Bot } from '../../shared/bot-types'
import { IM_BRIDGE_CHANNELS, type ImBridgeChannelId } from '../../shared/im-bridge/im-bridge-schemas'
import { mayContactOwner } from '../../shared/ztc-bots/pelago-org-authority'
import { resolveEscalationTargetBot } from '../../shared/ztc-bots/pelago-org-tree'
import { sliceAtCodeUnitLimit } from '../../shared/text/surrogate-safe-text-slice'
import { botHomeFolder } from '../bots/bot-home'
import { newestTurnIsWork } from '../bots/pelago-duty/pelago-work-turn'
import { collectActiveModelFabricVaultSecrets } from '../pelago-direct/pelago-direct-model-catalog'
import { scrubVaultProxyText } from '../pelago-direct/pelago-direct-vault-scrubber'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { IM_MAX_OUTBOUND_FILES_PER_TURN, prepareImOutboundFile } from './im-bridge-outbound-file'

const BURST_WINDOW_MS = 60_000
const sendTimestampsBySession = new Map<string, number[]>()

function checkSessionFileBurst(sessionId: string, now = Date.now()): boolean {
  const recent = (sendTimestampsBySession.get(sessionId) ?? []).filter((ts) => now - ts < BURST_WINDOW_MS)
  if (recent.length >= IM_MAX_OUTBOUND_FILES_PER_TURN) {
    sendTimestampsBySession.set(sessionId, recent)
    return false
  }
  recent.push(now)
  sendTimestampsBySession.set(sessionId, recent)
  if (sendTimestampsBySession.size > 256) {
    const oldestKey = sendTimestampsBySession.keys().next().value
    if (oldestKey) {
      sendTimestampsBySession.delete(oldestKey)
    }
  }
  return true
}

export async function isChatAppConnected(runtime: OrcaRuntimeService): Promise<boolean> {
  const { config } = await runtime.imBridge.configStore.readConfig()
  return IM_BRIDGE_CHANNELS.some((channel) => config[channel].enabled && Boolean(config[channel].pairedOwner))
}

/** An employee who answers to a manager sends the owner a file when the owner asked them: in this chat, by a task of
 *  the owner's own or by a schedule. Not for work that came from a colleague or from an event. */
async function assertMayReachOwner(
  runtime: OrcaRuntimeService,
  bot: Bot,
  sessionId: string
): Promise<void> {
  const bots = runtime.bots.list()
  const departments = await runtime.pelagoOrg.listDepartments().catch(() => [])
  if (mayContactOwner(bot, bots, departments)) {
    return
  }
  const delegation = await runtime.pelagoOrg.findActiveDelegationForSession(sessionId)
  if (delegation ? delegation.issuerBotId === null : !(await newestTurnIsWork(runtime, sessionId))) {
    return
  }
  const manager = resolveEscalationTargetBot(bots, bot.id, departments)
  throw new Error(
    `Not sent: what goes to the owner goes through ${manager?.name ?? 'your manager'}. Save the file in your Shared Deliverable Workspace and hand it in with your report; they pass it on.`
  )
}

export async function sendCollabImFile(
  runtime: OrcaRuntimeService,
  callerBot: Bot,
  sessionId: string,
  input: {
    path: string
    caption?: string
    channel?: ImBridgeChannelId
    cwd: string
    allowedRoots?: readonly string[]
    readonlyAllowedFiles?: readonly string[]
    secrets?: readonly string[]
  }
): Promise<Record<string, unknown>> {
  await assertMayReachOwner(runtime, callerBot, sessionId)
  const { config } = await runtime.imBridge.configStore.readConfig()
  const activePending = runtime.imBridge.chatRouter.findActiveTargetForSession(sessionId)
  const targetChannels: {
    channel: ImBridgeChannelId
    dmChatId: string
    replyToMessageId?: string
  }[] = []
  if (input.channel) {
    const chCfg = config[input.channel]
    if (!chCfg.enabled || !chCfg.pairedOwner) {
      throw new Error(`IM channel "${input.channel}" is not enabled and paired with the owner.`)
    }
    targetChannels.push({
      channel: input.channel,
      dmChatId: chCfg.pairedOwner.dmChatId,
      ...(activePending?.channel === input.channel && activePending.replyToMessageId
        ? { replyToMessageId: activePending.replyToMessageId }
        : {})
    })
  } else if (activePending) {
    const chCfg = config[activePending.channel]
    if (chCfg.enabled && chCfg.pairedOwner?.dmChatId === activePending.dmChatId) {
      targetChannels.push(activePending)
    }
  }
  if (targetChannels.length === 0) {
    const enabledPaired: { channel: ImBridgeChannelId; dmChatId: string }[] = []
    for (const ch of IM_BRIDGE_CHANNELS) {
      const chCfg = config[ch]
      if (chCfg.enabled && chCfg.pairedOwner) {
        enabledPaired.push({ channel: ch, dmChatId: chCfg.pairedOwner.dmChatId })
      }
    }
    if (enabledPaired.length > 1) {
      throw new Error(
        'Multiple IM channels (Feishu & Telegram) are paired; pass explicit "channel" ("feishu" or "telegram") when sending files outside an active IM conversation.'
      )
    }
    targetChannels.push(...enabledPaired)
  }
  if (targetChannels.length === 0) {
    throw new Error('No enabled and paired IM channel (Feishu/Telegram) is available to receive files.')
  }
  if (!checkSessionFileBurst(sessionId)) {
    throw new Error(`Rate limit reached: at most ${IM_MAX_OUTBOUND_FILES_PER_TURN} files per minute.`)
  }
  const [globalSecrets, imSecrets] = await Promise.all([
    collectActiveModelFabricVaultSecrets().catch(() => []),
    runtime.imBridge.configStore.vault.listAllSecrets().catch(() => [])
  ])
  const secrets = [...new Set([...(input.secrets ?? []), ...globalSecrets, ...imSecrets])]
  const homeDir = botHomeFolder(callerBot)
  const allowedRoots = [
    ...new Set([input.cwd, homeDir, ...(input.allowedRoots ?? [])].filter(Boolean))
  ]
  const prepared = await prepareImOutboundFile({
    rawPath: input.path,
    cwd: input.cwd || homeDir,
    allowedRoots,
    readonlyAllowedFiles: input.readonlyAllowedFiles,
    secrets
  })
  if (!prepared.ok) {
    if (prepared.blockedCategory) {
      const safeName = basename(input.path).slice(0, 120)
      await runtime.pelagoOrg
        .recordAudit({
          actorKind: 'bot',
          actorBotId: callerBot.id,
          actorBotName: callerBot.name,
          action: 'im.outbound_file_blocked',
          targetId: safeName,
          summary: `Blocked IM outbound file "${safeName}" (${prepared.blockedCategory})`,
          reason: prepared.error.slice(0, 240),
          afterJson: JSON.stringify({
            fileName: safeName,
            category: prepared.blockedCategory,
            channels: targetChannels.map((c) => c.channel)
          })
        })
        .catch(() => undefined)
    }
    throw new Error(prepared.error)
  }
  const safeCaption = input.caption?.trim()
    ? sliceAtCodeUnitLimit(scrubVaultProxyText(input.caption.trim(), secrets), 800)
    : undefined
  const sent: { channel: ImBridgeChannelId; messageId: string }[] = []
  const errors: string[] = []
  for (const target of targetChannels) {
    try {
      const msgId = await runtime.imBridge.transports.sendMedia({
        channel: target.channel,
        dmChatId: target.dmChatId,
        replyToMessageId: target.replyToMessageId,
        kind: prepared.kind,
        bytes: prepared.bytes,
        fileName: prepared.fileName,
        mediaType: prepared.mediaType,
        caption: safeCaption
      })
      if (msgId) {
        sent.push({ channel: target.channel, messageId: msgId })
      }
    } catch (err) {
      const rawErr = err instanceof Error ? err.message : String(err)
      errors.push(`${target.channel}: ${sliceAtCodeUnitLimit(scrubVaultProxyText(rawErr, secrets), 220)}`)
    }
  }
  if (sent.length === 0) {
    throw new Error(
      errors.length > 0
        ? `Failed to deliver file over IM (${errors.join('; ')}).`
        : 'IM channel transport is not currently connected; file was not sent.'
    )
  }
  return {
    ok: true,
    fileName: prepared.fileName,
    kind: prepared.kind,
    bytes: prepared.bytes.byteLength,
    delivered: sent
  }
}

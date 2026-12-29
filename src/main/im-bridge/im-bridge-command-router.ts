// Zero-token IM slash commands: /pair, /status, /briefing, /approvals, /to, /stop, /model, /help.
import type { Bot } from '../../shared/bot-types'
import {
  PELAGO_ACTIVE_DELEGATION_STATUSES,
  type PelagoDelegationRecord
} from '../../shared/ztc-bots/pelago-delegation-contract'
import type { PelagoDepartmentRecord } from '../../shared/ztc-bots/pelago-department-schema'
import {
  buildPelagoOperatingDigest,
  PELAGO_DIGEST_WINDOW_MS,
  type PelagoDigestPeriod
} from '../../shared/ztc-bots/pelago-operating-digest'
import type { PelagoOperatingDigestMode } from '../../shared/ztc-bots/ztc-shared-defaults-schema'
import type { ZtcEventEnvelope, ZtcEventRule } from '../../shared/ztc-events/ztc-event-types'
import { collectActiveModelFabricVaultSecrets } from '../pelago-direct/pelago-direct-model-catalog'
import { scrubDirectToolText } from '../pelago-direct/pelago-direct-output-sanitizer'
import {
  formatImApprovalsReply,
  formatImBriefingReply,
  formatImHelpText,
  formatImModelInspectReply,
  formatImPairingOutcome,
  formatImStatusReply,
  parseImBriefingArgs,
  parseImModelSpec,
  resolveModelCommandArgs,
  sanitizeImInlineText,
  type ParsedImModelSpec
} from './im-bridge-command-format'
import {
  isImCommandForOtherBot,
  parseImSlashCommand,
  resolveDefaultImBot,
  resolveImBotBySelector,
  type ImInboundMessage,
  type ImSlashCommand
} from './im-bridge-inbound-types'
import type { ImBridgePairingStore } from './im-bridge-pairing-store'
import { handleImPipelineCommand, type ImPipelineCommandDeps } from './im-bridge-pipeline-command'
import { imReplyWords, type ImReplyWords } from './im-bridge-reply-words'
import { handleImSlashApprovalCommand, type ImSlashApprovalDeps } from './im-bridge-slash-approval'

export type ImPendingInlineApprovalSummary = {
  sessionId: string
  itemId: string
  botName?: string
  title: string
}

export type ImCommandRouterDeps = ImSlashApprovalDeps & {
  pairing: Pick<ImBridgePairingStore, 'verifyAndBind'>
  listBots: () => readonly Bot[]
  listDepartments: () => Promise<readonly PelagoDepartmentRecord[]>
  listDelegations: () => Promise<readonly PelagoDelegationRecord[]>
  listRecentEvents: (sinceMs: number, limit: number) => Promise<readonly ZtcEventEnvelope[]>
  listEventRules: () => Promise<readonly ZtcEventRule[]>
  listPendingInlineApprovals: () => Promise<readonly ImPendingInlineApprovalSummary[]>
  isBotSessionWorking: (sessionId: string) => boolean
  setActiveBotId: (channel: ImInboundMessage['channel'], botId: string) => Promise<void>
  stopBotSession: (bot: Bot, words: ImReplyWords) => Promise<{ stopped: boolean; message: string }>
  switchBotModel: (bot: Bot, spec: ParsedImModelSpec, words: ImReplyWords) => Promise<string>
  repushPendingApprovals?: (channel: ImInboundMessage['channel']) => Promise<number>
  pipelines?: ImPipelineCommandDeps
  generateBriefing?: (args: {
    period: PelagoDigestPeriod
    mode?: PelagoOperatingDigestMode
  }) => Promise<string>
  collectSecrets?: () => Promise<string[]>
  getTelegramBotUsername?: () => string | undefined
}

export type ImCommandResult = {
  handled: true
  replyText: string
  markdown?: boolean
}

export class ImBridgeCommandRouter {
  constructor(private readonly deps: ImCommandRouterDeps) {}

  private get words(): ImReplyWords { return imReplyWords(this.deps.getLocale?.()) }

  private async safeRead<T>(
    task: () => Promise<readonly T[]>,
    degraded: { flag: boolean }
  ): Promise<readonly T[]> {
    try {
      return await task()
    } catch {
      degraded.flag = true
      return []
    }
  }

  private async scrubResult(res: ImCommandResult): Promise<ImCommandResult> {
    const secrets = await (
      this.deps.collectSecrets ?? collectActiveModelFabricVaultSecrets
    )().catch(() => [])
    return { ...res, replyText: scrubDirectToolText(res.replyText, secrets) }
  }

  /** Handles `/pair <code>` BEFORE paired-owner check (silent in group chats, rate-limited, single-use). */
  async tryHandlePairingCommand(msg: ImInboundMessage): Promise<ImCommandResult | null> {
    if (!msg.isPrivateChat) {
      return null
    }
    const cmd = parseImSlashCommand(msg.text)
    if (!cmd || cmd.name !== 'pair') {
      return null
    }
    if (isImCommandForOtherBot(cmd, msg.channel, this.deps.getTelegramBotUsername?.())) {
      return null
    }
    const outcome = await this.deps.pairing.verifyAndBind(msg.channel, {
      rawCode: cmd.args[0] ?? '',
      senderUserId: msg.senderUserId,
      senderDisplayName: msg.senderDisplayName,
      dmChatId: msg.chatId,
      isPrivateChat: msg.isPrivateChat
    })
    return { handled: true, ...formatImPairingOutcome(outcome, this.deps.getLocale?.() ?? 'en') }
  }

  /** Executes zero-token owner slash commands; returns `null` when message is normal employee chat. */
  async tryHandleOwnerCommand(
    msg: ImInboundMessage,
    context: { activeBotId?: string; defaultBotId?: string }
  ): Promise<ImCommandResult | null> {
    const cmd = parseImSlashCommand(msg.text)
    if (!cmd || isImCommandForOtherBot(cmd, msg.channel, this.deps.getTelegramBotUsername?.())) {
      return null
    }
    let result: ImCommandResult
    switch (cmd.name) {
      case 'help':
      case 'start':
        result = {
          handled: true,
          markdown: true,
          replyText: formatImHelpText(this.deps.getLocale?.() ?? 'en')
        }
        break
      case 'status':
        result = await this.handleStatus(context)
        break
      case 'briefing':
      case 'digest':
        result = await this.handleBriefing(cmd)
        break
      case 'approvals':
        result = await this.handleApprovals(msg.channel)
        break
      case 'approve':
      case 'deny':
        result = await handleImSlashApprovalCommand(this.deps, cmd, msg.channel)
        break
      case 'to':
        result = await this.handleSwitchTarget(msg.channel, cmd)
        break
      case 'stop':
        result = await this.handleStop(cmd, context)
        break
      case 'model':
        result = await this.handleModel(cmd, context)
        break
      case 'pipeline':
        result = await handleImPipelineCommand(this.deps.pipelines, cmd, this.words)
        break
      default:
        result = {
          handled: true,
          markdown: true,
          replyText: this.words.unknownCommand(sanitizeImInlineText(cmd.name, 32))
        }
    }
    return this.scrubResult(result)
  }

  private async handleStatus(context: {
    activeBotId?: string
    defaultBotId?: string
  }): Promise<ImCommandResult> {
    const bots = this.deps.listBots()
    const degraded = { flag: false }
    const [departments, proposals, delegations, inlineApprovals, externalCliAsks] = await Promise.all([
      this.safeRead(() => this.deps.listDepartments(), degraded),
      this.safeRead(() => this.deps.listPendingProposals(), degraded),
      this.safeRead(() => this.deps.listDelegations(), degraded),
      this.safeRead(() => this.deps.listPendingInlineApprovals(), degraded),
      this.safeRead(() => this.deps.listPendingExternalCliAsks?.() ?? Promise.resolve([]), degraded)
    ])
    const activeTarget = resolveDefaultImBot(bots, {
      activeBotId: context.activeBotId,
      defaultBotId: context.defaultBotId,
      departments
    })
    const activeStatuses = new Set<string>(PELAGO_ACTIVE_DELEGATION_STATUSES)
    const activeDelegations = delegations.filter((d) => activeStatuses.has(d.status)).length
    return {
      handled: true,
      markdown: true,
      replyText: formatImStatusReply({
        bots,
        activeDelegations,
        pendingApprovalCount: proposals.length + inlineApprovals.length + externalCliAsks.length,
        activeTargetBotId: activeTarget?.id,
        isBotSessionWorking: (sid) => this.deps.isBotSessionWorking(sid),
        degraded: degraded.flag,
        words: this.words
      })
    }
  }

  private async handleBriefing(cmd: ImSlashCommand): Promise<ImCommandResult> {
    const { period, modeOverride } = parseImBriefingArgs(cmd.args)
    if (this.deps.generateBriefing) {
      try {
        const replyText = await this.deps.generateBriefing({ period, ...(modeOverride ? { mode: modeOverride } : {}) })
        if (replyText.trim()) { return { handled: true, markdown: true, replyText } }
      } catch {
        // Fall through to deterministic zero-token briefing counts below.
      }
    }
    const now = Date.now()
    const windowStart = now - PELAGO_DIGEST_WINDOW_MS[period]
    const eventLimit = 200
    const degraded = { flag: false }
    const [delegations, proposals, events, rules] = await Promise.all([
      this.safeRead(() => this.deps.listDelegations(), degraded),
      this.safeRead(() => this.deps.listPendingProposals(), degraded),
      this.safeRead(() => this.deps.listRecentEvents(windowStart, eventLimit), degraded),
      this.safeRead(() => this.deps.listEventRules(), degraded)
    ])
    const bots = this.deps.listBots().map((b) => ({ id: b.id, name: b.name, paused: b.paused }))
    const { stats } = buildPelagoOperatingDigest({
      period, now, eventsTruncated: events.length >= eventLimit, eventFetchLimit: eventLimit,
      bots, delegations, pendingProposalCount: proposals.length, events, rules
    })
    return {
      handled: true,
      markdown: true,
      replyText: formatImBriefingReply(period, stats, degraded.flag, this.deps.getLocale?.() ?? 'en')
    }
  }

  private async handleApprovals(channel: ImInboundMessage['channel']): Promise<ImCommandResult> {
    const degraded = { flag: false }
    const [proposals, inlineApprovals, externalCliAsks] = await Promise.all([
      this.safeRead(() => this.deps.listPendingProposals(), degraded),
      this.safeRead(() => this.deps.listPendingInlineApprovals(), degraded),
      this.safeRead(() => this.deps.listPendingExternalCliAsks?.() ?? Promise.resolve([]), degraded)
    ])
    if (proposals.length === 0 && inlineApprovals.length === 0 && externalCliAsks.length === 0) {
      return {
        handled: true,
        replyText: degraded.flag
          ? `${this.words.nothingToApprove} ${this.words.someUnreadable}`
          : this.words.nothingToApprove
      }
    }
    const repushed = this.deps.repushPendingApprovals
      ? await this.deps.repushPendingApprovals(channel).catch(() => 0)
      : 0
    return {
      handled: true,
      markdown: true,
      replyText: formatImApprovalsReply(proposals, inlineApprovals, repushed, externalCliAsks, this.words)
    }
  }

  private async handleSwitchTarget(channel: ImInboundMessage['channel'], cmd: ImSlashCommand): Promise<ImCommandResult> {
    if (!cmd.rawArgs) { return { handled: true, replyText: this.words.toUsage } }
    const departments = await this.deps.listDepartments().catch(() => [])
    const bot = resolveImBotBySelector(this.deps.listBots(), cmd.rawArgs, departments)
    if (!bot) { return { handled: true, replyText: this.words.employeeNotFound(sanitizeImInlineText(cmd.rawArgs, 64)) } }
    await this.deps.setActiveBotId(channel, bot.id)
    return { handled: true, markdown: true, replyText: this.words.talkingTo(sanitizeImInlineText(bot.name, 64)) }
  }

  private async handleStop(cmd: ImSlashCommand, context: { activeBotId?: string; defaultBotId?: string }): Promise<ImCommandResult> {
    const departments = await this.deps.listDepartments().catch(() => [])
    const bot = resolveDefaultImBot(this.deps.listBots(), {
      overrideSelector: cmd.rawArgs || undefined, activeBotId: context.activeBotId, defaultBotId: context.defaultBotId, departments
    })
    if (!bot) { return { handled: true, replyText: this.words.nobodyToStop } }
    const res = await this.deps.stopBotSession(bot, this.words)
    return { handled: true, replyText: res.message }
  }

  private async handleModel(cmd: ImSlashCommand, context: { activeBotId?: string; defaultBotId?: string }): Promise<ImCommandResult> {
    const bots = this.deps.listBots()
    const departments = await this.deps.listDepartments().catch(() => [])
    const { bot: targetBot, rawSpec } = resolveModelCommandArgs(bots, departments, cmd, context)
    if (!targetBot) { return { handled: true, replyText: this.words.employeeNotFound(sanitizeImInlineText(cmd.rawArgs, 64)) } }
    if (!rawSpec) { return { handled: true, markdown: true, replyText: formatImModelInspectReply(targetBot, this.words) } }
    const parsed = parseImModelSpec(rawSpec)
    if (!parsed) {
      return { handled: true, replyText: this.words.badModel(sanitizeImInlineText(rawSpec, 64)) }
    }
    return { handled: true, markdown: true, replyText: await this.deps.switchBotModel(targetBot, parsed, this.words) }
  }
}

// Formatting, sanitization & model-spec parsers for Pelago IM Bridge zero-token slash commands.
import { BOT_AGENTS, type Bot, type BotAgent } from '../../shared/bot-types'
import { isValidModelFabricSelection } from '../../shared/model-fabric/model-fabric-identifiers'
import { sliceAtCodeUnitLimit } from '../../shared/text/surrogate-safe-text-slice'
import type { PelagoGovernanceProposalRecord } from '../../shared/ztc-bots/pelago-governance-contract'
import type { UnifiedApprovalAsk } from '../../shared/approvals/unified-approval-ask'
import { computeScreenAskIdForProposal } from '../../shared/approvals/screen-ask-id'
import type { PelagoDepartmentRecord } from '../../shared/ztc-bots/pelago-department-schema'
import {
  resolveDefaultImBot,
  resolveImBotBySelector,
  resolveImBotExact,
  type ImSlashCommand
} from './im-bridge-inbound-types'

export {
  formatImBriefingReply,
  formatImHelpText,
  formatImPairingOutcome,
  parseImBriefingArgs
} from './im-bridge-command-copy'

const VALID_BOT_AGENTS = new Set<string>(BOT_AGENTS)
const CONTROL_CHAR_RE = /\p{Cc}/u
const CONTROL_CHARS_GLOBAL_RE = /\p{Cc}+/gu

export function isBotAgent(value: string): value is BotAgent {
  return VALID_BOT_AGENTS.has(value)
}

/** Collapses newlines/control chars and escapes markdown delimiters in untrusted inline labels. */
export function sanitizeImInlineText(raw: string, maxChars = 160): string {
  const collapsed = raw
    .replace(CONTROL_CHARS_GLOBAL_RE, ' ')
    .replace(/[\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g, '')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[<>]/g, '')
    .replace(/\s+/g, ' ')
    .replaceAll('`', "'")
    .replaceAll('*', '')
    .trim()
  return sliceAtCodeUnitLimit(collapsed, maxChars)
}

export function formatImStatusBotLine(bot: Bot, working: boolean, isTarget: boolean): string {
  const state = bot.paused ? 'paused' : working ? 'working' : 'idle'
  const role = bot.org?.role === 'chief' ? ' · $chief' : ''
  const rawModel = bot.modelFabric
    ? `${bot.agent} (${bot.modelFabric.providerId}/${bot.modelFabric.modelId})`
    : bot.launch?.model
      ? `${bot.agent}/${bot.launch.model}`
      : bot.agent
  const star = isTarget ? ' ★' : ''
  return `- **${sanitizeImInlineText(bot.name, 64)}**${star}${role} — \`${state}\` · \`${sanitizeImInlineText(rawModel, 96)}\``
}

export type ParsedImModelSpec = {
  agent?: BotAgent
  model?: string
  modelFabric?: { providerId: string; modelId: string } | null
}

export function parseImModelSpec(rawSpec: string): ParsedImModelSpec | null {
  if (CONTROL_CHAR_RE.test(rawSpec)) {
    return null
  }
  const trimmed = rawSpec.trim()
  if (!trimmed || trimmed.length > 256 || trimmed.startsWith('/') || trimmed.endsWith('/')) {
    return null
  }
  const lower = trimmed.toLowerCase()
  if (isBotAgent(lower)) {
    return { agent: lower, modelFabric: null }
  }
  const slashIdx = trimmed.indexOf('/')
  if (slashIdx > 0 && slashIdx < trimmed.length - 1) {
    const leftLower = trimmed.slice(0, slashIdx).trim().toLowerCase()
    const right = trimmed.slice(slashIdx + 1).trim()
    if (!leftLower || !right) {
      return null
    }
    if (leftLower === 'pelago-direct') {
      const subSlash = right.indexOf('/')
      if (subSlash > 0 && subSlash < right.length - 1) {
        const providerId = right.slice(0, subSlash).trim().toLowerCase()
        const modelId = right.slice(subSlash + 1).trim()
        if (isValidModelFabricSelection({ providerId, modelId })) {
          return { agent: 'pelago-direct', modelFabric: { providerId, modelId } }
        }
      }
      return null
    }
    if (isBotAgent(leftLower)) {
      return { agent: leftLower, model: right, modelFabric: null }
    }
    if (isValidModelFabricSelection({ providerId: leftLower, modelId: right })) {
      return { agent: 'pelago-direct', modelFabric: { providerId: leftLower, modelId: right } }
    }
    return null
  }
  return { model: trimmed }
}

/** Resolves `/model [bot name with spaces] [spec]` without confusing multi-word names or agent specs. */
export function resolveModelCommandArgs(
  bots: readonly Bot[],
  departments: readonly PelagoDepartmentRecord[],
  cmd: ImSlashCommand,
  context: { activeBotId?: string; defaultBotId?: string }
): { bot: Bot | null; rawSpec: string } {
  if (cmd.args.length === 0) {
    return { bot: resolveDefaultImBot(bots, { ...context, departments }), rawSpec: '' }
  }
  // Exact full-argument bot match handles multi-word inspection like `/model Code Reviewer`.
  const exactFull = resolveImBotExact(bots, cmd.rawArgs, departments)
  if (exactFull) {
    return { bot: exactFull, rawSpec: '' }
  }
  if (cmd.args.length === 1) {
    const token = cmd.args[0]!
    if (parseImModelSpec(token) && (isBotAgent(token.toLowerCase()) || token.includes('/'))) {
      return { bot: resolveDefaultImBot(bots, { ...context, departments }), rawSpec: token }
    }
    const prefixBot = resolveImBotBySelector(bots, token, departments)
    if (prefixBot) {
      return { bot: prefixBot, rawSpec: '' }
    }
    return { bot: resolveDefaultImBot(bots, { ...context, departments }), rawSpec: token }
  }
  for (let split = cmd.args.length - 1; split >= 1; split -= 1) {
    const candidateBot = resolveImBotExact(bots, cmd.args.slice(0, split).join(' '), departments)
    if (candidateBot) {
      return { bot: candidateBot, rawSpec: cmd.args.slice(split).join(' ') }
    }
  }
  const fallbackFirst = resolveImBotBySelector(bots, cmd.args[0]!, departments)
  if (fallbackFirst) {
    return { bot: fallbackFirst, rawSpec: cmd.args.slice(1).join(' ') }
  }
  return { bot: null, rawSpec: '' }
}

export function formatImApprovalsReply(
  proposals: readonly PelagoGovernanceProposalRecord[],
  inlineApprovals: readonly { botName?: string; title: string }[],
  repushed: number,
  externalCliAsks: readonly UnifiedApprovalAsk[] = []
): string {
  const lines = ['**Pending Approvals**', '']
  if (externalCliAsks.length > 0) {
    lines.push(`**External CLI Tool Gates (${externalCliAsks.length})**`)
    for (const ask of externalCliAsks.slice(0, 10)) {
      const who = ask.botName ? `${sanitizeImInlineText(ask.botName, 40)} · ` : ''
      lines.push(
        `- \`${ask.askId}\` · \`${ask.screenAskId}\` · ${who}${sanitizeImInlineText(ask.title, 120)}`
      )
    }
    lines.push('')
  }
  if (proposals.length > 0) {
    lines.push(`**Company Governance (${proposals.length})**`)
    for (const p of proposals.slice(0, 10)) {
      lines.push(
        `- \`${p.proposalId.slice(0, 8)}\` · \`${computeScreenAskIdForProposal(p)}\` · ${sanitizeImInlineText(p.actorBotName, 48)}: ${sanitizeImInlineText(p.summary, 140)}`
      )
    }
    lines.push('')
  }
  if (inlineApprovals.length > 0) {
    lines.push(`**Agent Tool Approvals (${inlineApprovals.length})**`)
    for (const item of inlineApprovals.slice(0, 10)) {
      const who = item.botName ? `${sanitizeImInlineText(item.botName, 48)}: ` : ''
      lines.push(`- ${who}${sanitizeImInlineText(item.title, 140)}`)
    }
  }
  if (repushed > 0) {
    lines.push('', `Sent ${repushed} interactive approval card(s) below.`)
  }
  return lines.join('\n')
}

export function formatImStatusReply(input: {
  bots: readonly Bot[]
  activeDelegations: number
  pendingApprovalCount: number
  activeTargetBotId?: string
  isBotSessionWorking: (sessionId: string) => boolean
  degraded: boolean
}): string {
  const lines = [
    `**Pelago Status** · ${input.bots.length} employees · ${input.activeDelegations} active delegations · ${input.pendingApprovalCount} pending approvals`,
    ''
  ]
  if (input.bots.length === 0) {
    lines.push('No employees created yet in Pelago Desktop.')
  } else {
    for (const bot of input.bots.slice(0, 20)) {
      const working = Boolean(bot.chatSessionId && input.isBotSessionWorking(bot.chatSessionId))
      lines.push(formatImStatusBotLine(bot, working, bot.id === input.activeTargetBotId))
    }
  }
  if (input.degraded) {
    lines.push('', '(Some host status stores were temporarily unavailable.)')
  }
  return lines.join('\n')
}

export function formatImModelInspectReply(bot: Bot): string {
  const modelDesc = bot.modelFabric
    ? `${bot.agent} · Model Routing Center ${bot.modelFabric.providerId}/${bot.modelFabric.modelId}`
    : `${bot.agent}${bot.launch?.model ? ` / ${bot.launch.model}` : ''}`
  return `**${sanitizeImInlineText(bot.name, 64)}** current model: \`${sanitizeImInlineText(modelDesc, 128)}\``
}

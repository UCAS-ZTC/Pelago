// Per-message WeakMap fact extraction for colleague-reply thread pairing.
// Reads botRequest cards strictly via `nativeChatBotCardOf` to uphold the card-reader ratchet.
import type { NativeChatMessage } from '../../../../../../shared/native-chat/native-chat-types'
import { nativeChatBotCardOf } from '../../../../../../shared/native-chat/bot-cards/native-chat-bot-card-kind'
import { isNativeChatContextClear } from '../../../../../../shared/agent-session/conversation-context/agent-session-context-clear'
import {
  colleagueAskNoticeOfMessage,
  type PelagoColleagueAskNotice
} from '../../../../../../shared/ztc-bots/pelago-colleague-ask-row'
import { parseColleagueRepliesFromMessage } from '../../../../../../shared/ztc-bots/pelago-colleague-mail-parse'
import type { ParsedColleagueReply } from '../../../../../../shared/ztc-bots/pelago-colleague-reply-parse'
import type { BotRequestCard } from '../../../../../../shared/bots/bot-request-card'

export type LegacyToolDispatchHint = Readonly<{
  target: string | null
  title: string | null
  delegationIds: readonly string[]
}>

export type MessageColleagueFacts = Readonly<{
  askNotice: PelagoColleagueAskNotice | null
  peerAskCard: BotRequestCard | null
  legacyDispatches: readonly LegacyToolDispatchHint[]
  canceledRefIds: readonly string[]
  replies: readonly ParsedColleagueReply[]
  isContextClear: boolean
  isDisallowedOrigin: boolean
  isHumanPrompt: boolean
  plainProse: string
  hasImages: boolean
}>

const DISALLOWED_WORK_ORIGINS = new Set([
  'event',
  'pipeline',
  'check',
  'approval',
  'outcome',
  'subrun',
  'tool'
])
const DISALLOWED_WORK_KINDS = new Set(['assigned', 'redo'])
const REF_ID_GLOBAL_RE = /\b((?:D-[0-9a-zA-Z-]{4,})|(?:msg_[0-9a-zA-Z_-]{4,}))\b/g
const SHELL_TOOL_NAMES = new Set(['run_shell', 'bash', 'shell', 'exec_command', 'execute_command'])
const SHELL_DISPATCH_RE = /\b(?:bot\s+(?:dispatch|delegation\s+create)|orchestration\s+send)\b/i
const SHELL_CANCEL_RE = /\bbot\s+delegation\s+cancel\b/i
const SHELL_ID_RE = /--id\s+(?:"([^"]+)"|'([^']+)'|(\S+))/i
const SHELL_TO_RE = /(?:--to|--bot)\s+(?:"([^"]+)"|'([^']+)'|(\S+))/i
const SHELL_TITLE_RE = /(?:--title|--subject)\s+(?:"([^"]+)"|'([^']+)'|(\S+))/i

const factsCache = new WeakMap<NativeChatMessage, MessageColleagueFacts>()
let parsedCounter = 0

export function readColleagueFactsParseCount(): number {
  return parsedCounter
}

function asString(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null
}

function stripBotPrefix(value: string | null): string | null {
  if (!value) {
    return null
  }
  return value.replace(/^bot:/i, '').replace(/^dept:/i, '').trim() || null
}

function readToolActivityHints(message: NativeChatMessage): {
  dispatches: readonly LegacyToolDispatchHint[]
  canceledRefIds: readonly string[]
} {
  if (message.role !== 'assistant' && message.role !== 'tool') {
    return { dispatches: [], canceledRefIds: [] }
  }
  const dispatches: LegacyToolDispatchHint[] = []
  const canceledRefIds: string[] = []
  const resultIdsByCallId = new Map<string, string[]>()
  const erroredCallIds = new Set<string>()
  const anonymousResultIds: string[] = []
  for (const block of message.blocks) {
    if (block.type !== 'tool-result') {
      continue
    }
    if (block.isError) {
      if (block.callId) {
        erroredCallIds.add(block.callId)
      }
      continue
    }
    const found = [...block.output.matchAll(REF_ID_GLOBAL_RE)].map((match) => match[1]!)
    if (found.length === 0) {
      continue
    }
    if (block.callId) {
      resultIdsByCallId.set(block.callId, found)
    } else {
      anonymousResultIds.push(...found)
    }
  }
  for (const block of message.blocks) {
    if (block.type !== 'tool-call') {
      continue
    }
    const name = block.name.toLowerCase()
    const input =
      block.input && typeof block.input === 'object' && !Array.isArray(block.input)
        ? (block.input as Record<string, unknown>)
        : null
    const ids = (block.callId ? resultIdsByCallId.get(block.callId) : undefined) ?? []
    const callFailed = block.state === 'failed' || (block.callId ? erroredCallIds.has(block.callId) : false)
    if (name === 'delegation_dispatch' || name === 'teammate_send') {
      const target = stripBotPrefix(asString(input?.to_bot) ?? asString(input?.to))
      const title = asString(input?.title) ?? asString(input?.subject)
      dispatches.push({ target, title, delegationIds: ids })
      continue
    }
    if (name === 'delegation_action' && !callFailed && asString(input?.action) === 'cancel') {
      const id = asString(input?.delegation_id) ?? asString(input?.delegationId)
      if (id) {
        canceledRefIds.push(id)
      }
      continue
    }
    if (SHELL_TOOL_NAMES.has(name)) {
      const cmd = asString(input?.command) ?? asString(input?.cmd)
      if (!cmd) {
        continue
      }
      if (!callFailed && SHELL_CANCEL_RE.test(cmd)) {
        const idMatch = SHELL_ID_RE.exec(cmd)
        const id = (idMatch?.[1] ?? idMatch?.[2] ?? idMatch?.[3] ?? '').trim()
        if (id) {
          canceledRefIds.push(id)
        }
        continue
      }
      if (!SHELL_DISPATCH_RE.test(cmd)) {
        continue
      }
      const toMatch = SHELL_TO_RE.exec(cmd)
      const titleMatch = SHELL_TITLE_RE.exec(cmd)
      const target = stripBotPrefix(toMatch?.[1] ?? toMatch?.[2] ?? toMatch?.[3] ?? null)
      const title = (titleMatch?.[1] ?? titleMatch?.[2] ?? titleMatch?.[3] ?? null)?.trim() ?? null
      dispatches.push({ target, title, delegationIds: ids })
    }
  }
  if (anonymousResultIds.length > 0) {
    dispatches.push({ target: null, title: null, delegationIds: anonymousResultIds })
  }
  return { dispatches, canceledRefIds }
}

function readPeerAskCard(message: NativeChatMessage): BotRequestCard | null {
  if (message.role !== 'system') {
    return null
  }
  for (const block of message.blocks) {
    if (block.type !== 'text') {
      continue
    }
    const card = nativeChatBotCardOf(block)
    if (card?.kind === 'botRequest' && card.value.messageId && !card.value.client) {
      return card.value
    }
  }
  return null
}

function extractPlainProse(message: NativeChatMessage): string {
  if (message.role !== 'assistant' && message.role !== 'user') {
    return ''
  }
  return message.blocks
    .flatMap((block) =>
      block.type === 'text' && !block.providerFrame && !block.presentation ? [block.text] : []
    )
    .join('\n')
    .trim()
}

export function readMessageColleagueFacts(message: NativeChatMessage): MessageColleagueFacts {
  const cached = factsCache.get(message)
  if (cached) {
    return cached
  }
  parsedCounter += 1
  const work = message.from?.workNotice
  const isDisallowedOrigin =
    message.automationRun !== undefined ||
    message.asker !== undefined ||
    (work !== undefined &&
      (DISALLOWED_WORK_ORIGINS.has(work.origin) || DISALLOWED_WORK_KINDS.has(work.kind)))
  const isHumanPrompt =
    message.role === 'user' &&
    message.from === undefined &&
    message.automationRun === undefined &&
    message.asker === undefined &&
    message.orcaNotice === undefined &&
    message.unsent !== true
  const toolHints = readToolActivityHints(message)
  const facts: MessageColleagueFacts = {
    askNotice: colleagueAskNoticeOfMessage(message) ?? null,
    peerAskCard: readPeerAskCard(message),
    legacyDispatches: toolHints.dispatches,
    canceledRefIds: toolHints.canceledRefIds,
    replies: parseColleagueRepliesFromMessage(message),
    isContextClear: isNativeChatContextClear(message),
    isDisallowedOrigin,
    isHumanPrompt,
    plainProse: extractPlainProse(message),
    hasImages: message.blocks.some((block) => block.type === 'image-ref')
  }
  factsCache.set(message, facts)
  return facts
}

// Localizes structured Pelago Direct runtime turn-notices and upstream diagnostics emitted by main (R3-4, R2-12, R2-26).
import type { Translate } from '@/i18n/use-translate'
import type { PelagoApprovalNotice } from '../../../../../../shared/agent-session/journal/pelago-approval-notice'
import { localizeApprovalWaitNotice } from './pelago-approval-wait-notice-i18n'
import { localizePelagoChatLine } from './pelago-chat-line-i18n'
import { localizePelagoDirectCompactionNotice } from './pelago-direct-compaction-notice-i18n'

const COMPACT_TOOLS_NOTICE_RE =
  /^Compact tool mode enabled for (.+?) \((.+?) context\): loaded (\d+) core tools with on-demand expansion\.$/
const COMPACT_TOOLS_COUNT_NOTICE_RE =
  /^Compact tool mode enabled for (.+?) \((\d+) tools available\): loaded (\d+) core tools with on-demand expansion\.$/
const PLAIN_CHAT_FALLBACK_RE =
  /^Model "(.+?)" does not support native tool calling\. Automatically switched to plain-chat mode;/
const CHAT_ONLY_CONFIGURED_RE =
  /^Model "(.+?)" is configured or detected as chat-only \(no native tool calling\)\./
const OUTPUT_LIMIT_NOTICE_RE =
  /^Response reached the model output token limit and may be incomplete\./
const APPROVAL_WAIT_A2A_RE =
  /^Waiting for Founder approval before delegating to external A2A peer "(.+?)"(?: \((.+?)\))?\. Check Home Briefing, Org Governance, or IM\.$/
const STREAM_RESET_RETRY_RE =
  /^Model connection dropped before a reply arrived; trying again \((\d+)\/(\d+)\)\.$/
const WENT_IN_CIRCLES_RE = /^Stopped: the same thing was asked for again and again, and nothing new came of it\.$/
const STREAM_CUT_RETRY_RE =
  /^Model connection dropped in the middle of the reply; trying again \((\d+)\/(\d+)\)\.$/
const SERVICE_BUSY_RETRY_RE =
  /^The model service is busy \(HTTP (\d+)\); trying again \((\d+)\/(\d+)\)\.$/
const MODEL_FALLBACK_RE =
  /^The chosen model (\S+) is not available right now; this chat uses (\S+) instead\.$/
const NO_MODEL_LEFT_RE =
  /^The chosen model (\S+) is switched off or has no key, and no other model can take over\.$/
const BG_JOB_PROMOTED_RE =
  /^Promoted (.+) to background job ([^\s]+) to handle your new steering message\.$/
const BG_JOB_SETTLED_RE =
  /^Background job ([^\s]+) \((.+)\) (completed|failed)\.$/
const RUNAWAY_TOOL_ARGS_RE = /^runaway_tool_args:/i
const UPSTREAM_STREAM_RESET_RE = /^upstream_stream_reset:/i
const UPSTREAM_HTML_RESPONSE_RE = /^upstream_html_response:/i
const MALFORMED_SSE_WARNING_RE =
  /^malformed_sse:\s*Response may be incomplete\b[\s\S]*?(\d+)\s+malformed\b/i
const MALFORMED_SSE_ERROR_RE = /^malformed_sse:\s*Upstream returned\s+(\d+)\s+malformed\b/i
const MALFORMED_SSE_FALLBACK_RE = /^malformed_sse:/i
const REASONING_ONLY_EMPTY_RE = /^reasoning_only_empty_response:/i
const PELAGO_TURN_FAILED_RE = /^(?:pelago_turn_failed:|Agent\s+[\w-]+\s+failure\.?$)/i
const PELAGO_TURN_INTERRUPTED_RE =
  /^(?:pelago_turn_interrupted:|Agent\s+[\w-]+\s+interruption\.?$)/i

/** Returns true when `text` starts with a stable Pelago Direct upstream diagnostic prefix. */
export function isPelagoDirectDiagnosticNotice(text: string): boolean {
  const trimmed = text.trim()
  return (
    UPSTREAM_STREAM_RESET_RE.test(trimmed) ||
    UPSTREAM_HTML_RESPONSE_RE.test(trimmed) ||
    MALFORMED_SSE_FALLBACK_RE.test(trimmed) ||
    REASONING_ONLY_EMPTY_RE.test(trimmed) ||
    RUNAWAY_TOOL_ARGS_RE.test(trimmed)
  )
}

/** "run_shell(pnpm test)" is the job "pnpm test". */
function jobLabel(label: string): string {
  return /^\w+\(([\s\S]+)\)$/.exec(label)?.[1] ?? label
}

export function localizePelagoDirectTurnNotice(
  text: string,
  t: Translate,
  approvalNotice?: Pick<
    PelagoApprovalNotice,
    'state' | 'deciderName' | 'purpose' | 'boundary' | 'boundaryTarget' | 'boundaryDetail'
  >
): string {
  const trimmed = text.trim()
  if (trimmed === 'Checking if this model can read images...') {
    return t('pelago.direct.visionProbeChecking', 'Checking if this model can read images…')
  }
  if (
    trimmed ===
    'This model cannot read images, so a text description was used instead. You can switch to a model that supports images.'
  ) {
    return t(
      'pelago.direct.visionProbeUnsupported',
      "This model can't read images, so a text description was used instead. You can switch to a model that supports images."
    )
  }
  if (trimmed === 'The automatic summary could not be saved. This turn can continue, but later turns may need to summarize again.') {
    return t('pelago.direct.autoSummarySaveFailed', trimmed)
  }
  if (trimmed === 'This file is too large to back up; changing it cannot be undone.') {
    return t(
      'ztc.org.proposals.impactFileTooLargeNoUndo',
      'This file is too large to back up; changing it cannot be undone.'
    )
  }
  if (UPSTREAM_STREAM_RESET_RE.test(trimmed)) {
    return t(
      'pelago.direct.upstreamStreamReset',
      'The connection to the AI service broke while it was answering. Try again.'
    )
  }
  if (UPSTREAM_HTML_RESPONSE_RE.test(trimmed)) {
    return t(
      'pelago.direct.upstreamHtmlResponse',
      'The AI service sent a web page instead of an answer. It may be down, or the address (Base URL) may be wrong.'
    )
  }
  const malformedWarn = MALFORMED_SSE_WARNING_RE.exec(trimmed)
  if (malformedWarn?.[1]) {
    return t(
      'pelago.direct.malformedSseWarning',
      'This answer may be incomplete: {{count}} parts from the AI service could not be read.',
      { count: Number(malformedWarn[1]) }
    )
  }
  const malformedErr = MALFORMED_SSE_ERROR_RE.exec(trimmed)
  if (malformedErr?.[1]) {
    return t(
      'pelago.direct.malformedSseError',
      'The answer from the AI service could not be read ({{count}} damaged parts). Try again.',
      { count: Number(malformedErr[1]) }
    )
  }
  if (MALFORMED_SSE_FALLBACK_RE.test(trimmed)) {
    const countMatch = /(\d+)/.exec(trimmed)
    const count = countMatch?.[1] ? Number(countMatch[1]) : 1
    if (/Response may be incomplete/i.test(trimmed)) {
      return t(
        'pelago.direct.malformedSseWarning',
        'This answer may be incomplete: {{count}} parts from the AI service could not be read.',
        { count }
      )
    }
    return t(
      'pelago.direct.malformedSseError',
      'The answer from the AI service could not be read ({{count}} damaged parts). Try again.',
      { count }
    )
  }
  if (REASONING_ONLY_EMPTY_RE.test(trimmed)) {
    return t(
      'pelago.direct.reasoningOnlyEmptyResponse',
      'Only thought about it this time, without writing an answer.'
    )
  }
  if (RUNAWAY_TOOL_ARGS_RE.test(trimmed)) {
    return t(
      'pelago.uxGuards.errorRunawayToolArgs',
      'The AI kept repeating itself, so Pelago stopped this reply. Try again or choose another model.'
    )
  }
  if (PELAGO_TURN_FAILED_RE.test(trimmed)) {
    return t('pelago.direct.turnFailed', 'This reply failed before it was finished. Try again.')
  }
  if (PELAGO_TURN_INTERRUPTED_RE.test(trimmed)) {
    return t('pelago.direct.turnInterrupted', 'This reply was stopped before it was finished.')
  }
  const compactMatch = COMPACT_TOOLS_NOTICE_RE.exec(trimmed)
  if (compactMatch?.[1] && compactMatch[2] && compactMatch[3]) {
    return t(
      'pelago.direct.compactToolsNotice',
      '{{model}} can only read {{window}} at a time, so it starts with its {{count}} most used tools and gets others when needed.',
      { model: compactMatch[1], window: compactMatch[2], count: Number(compactMatch[3]) }
    )
  }
  const compactCountMatch = COMPACT_TOOLS_COUNT_NOTICE_RE.exec(trimmed)
  if (compactCountMatch?.[1] && compactCountMatch[2] && compactCountMatch[3]) {
    return t(
      'pelago.direct.compactToolsCountNotice',
      'There are {{total}} tools, so {{model}} starts with the {{count}} most used ones and gets others when needed.',
      {
        model: compactCountMatch[1],
        total: Number(compactCountMatch[2]),
        count: Number(compactCountMatch[3])
      }
    )
  }
  const fallbackMatch = PLAIN_CHAT_FALLBACK_RE.exec(trimmed)
  if (fallbackMatch?.[1]) {
    return t(
      'pelago.direct.plainChatFallbackNotice',
      'The model “{{model}}” cannot use tools, so this chat is text only: no files, web or teamwork. To use them, choose another model in Model Routing Center.',
      { model: fallbackMatch[1] }
    )
  }
  const chatOnlyMatch = CHAT_ONLY_CONFIGURED_RE.exec(trimmed)
  if (chatOnlyMatch?.[1]) {
    return t(
      'pelago.direct.chatOnlyConfiguredNotice',
      'The model “{{model}}” is set to text chat only: it cannot open files or the web here. To do that, choose another model in Model Routing Center.',
      { model: chatOnlyMatch[1] }
    )
  }
  if (OUTPUT_LIMIT_NOTICE_RE.test(trimmed)) {
    return t(
      'pelago.direct.outputLimitNotice',
      'This reply reached the length limit and may be incomplete. Send "continue" to get the rest.'
    )
  }
  const localizedCompaction = localizePelagoDirectCompactionNotice(trimmed, t)
  if (localizedCompaction !== null) {
    return localizedCompaction
  }
  const approvalWait = localizeApprovalWaitNotice(trimmed, t, approvalNotice)
  if (approvalWait !== null) {
    return approvalWait
  }
  const a2aWait = APPROVAL_WAIT_A2A_RE.exec(trimmed)
  if (a2aWait?.[1]) {
    const peerLabel = a2aWait[2] ? `${a2aWait[1]} (${a2aWait[2]})` : a2aWait[1]
    return t(
      'pelago.direct.waitingApprovalA2aNotice',
      'Waiting for your approval to give work to the outside team "{{peer}}". You can answer on Home.',
      { peer: peerLabel }
    )
  }
  const resetRetry = STREAM_RESET_RETRY_RE.exec(trimmed)
  if (resetRetry?.[1] && resetRetry[2]) {
    return t(
      'pelago.direct.streamResetRetry',
      'Model connection dropped before a reply arrived; trying again ({{attempt}}/{{total}}).',
      { attempt: resetRetry[1], total: resetRetry[2] }
    )
  }
  if (WENT_IN_CIRCLES_RE.test(trimmed)) {
    return t(
      'pelago.direct.wentInCircles',
      'Stopped: the same thing was asked for again and again, and nothing new came of it.'
    )
  }
  const cutRetry = STREAM_CUT_RETRY_RE.exec(trimmed)
  if (cutRetry?.[1] && cutRetry[2]) {
    return t(
      'pelago.direct.streamCutRetry',
      'The model connection dropped in the middle of the reply; going on from there ({{attempt}}/{{total}}).',
      { attempt: cutRetry[1], total: cutRetry[2] }
    )
  }
  const busyRetry = SERVICE_BUSY_RETRY_RE.exec(trimmed)
  if (busyRetry?.[1] && busyRetry[2] && busyRetry[3]) {
    return t(
      'pelago.direct.serviceBusyRetry',
      'The model service is busy (HTTP {{status}}); trying again ({{attempt}}/{{total}}).',
      { status: busyRetry[1], attempt: busyRetry[2], total: busyRetry[3] }
    )
  }
  const fallback = MODEL_FALLBACK_RE.exec(trimmed)
  if (fallback?.[1] && fallback[2]) {
    return t(
      'pelago.direct.modelFallback',
      'The chosen model {{chosen}} is not available right now, so this chat uses {{used}} instead. Check it in Model Routing Center.',
      { chosen: fallback[1], used: fallback[2] }
    )
  }
  const noModel = NO_MODEL_LEFT_RE.exec(trimmed)
  if (noModel?.[1]) {
    return t(
      'pelago.direct.noModelLeft',
      'The chosen model {{chosen}} is switched off or has no key, and no other model can take over. Turn it on in Model Routing Center, or choose another model for this employee.',
      { chosen: noModel[1] }
    )
  }
  const bgPromoted = BG_JOB_PROMOTED_RE.exec(trimmed)
  if (bgPromoted?.[1] && bgPromoted[2]) {
    return t(
      'pelago.direct.backgroundJobPromoted',
      '“{{label}}” goes on in the background, so your new message can be answered.',
      { label: jobLabel(bgPromoted[1]) }
    )
  }
  const bgSettled = BG_JOB_SETTLED_RE.exec(trimmed)
  if (bgSettled?.[1] && bgSettled[2] && bgSettled[3]) {
    return bgSettled[3] === 'completed'
      ? t(
          'pelago.direct.backgroundJobCompleted',
          '“{{label}}” finished in the background.',
          { label: jobLabel(bgSettled[2]) }
        )
      : t(
          'pelago.direct.backgroundJobFailed',
          '“{{label}}” failed in the background.',
          { label: jobLabel(bgSettled[2]) }
        )
  }
  return localizePelagoChatLine(trimmed, t) ?? text
}

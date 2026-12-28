// Localizes structured Pelago Direct runtime turn-notices and upstream diagnostics emitted by main (R3-4, R2-12, R2-26).
import type { Translate } from '@/i18n/use-translate'
import { localizeApprovalWaitNotice } from './pelago-approval-wait-notice-i18n'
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
const SERVICE_BUSY_RETRY_RE =
  /^The model service is busy \(HTTP (\d+)\); trying again \((\d+)\/(\d+)\)\.$/
const MODEL_FALLBACK_RE =
  /^The chosen model (\S+) is not available right now; this chat uses (\S+) instead\.$/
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

export function localizePelagoDirectTurnNotice(text: string, t: Translate): string {
  const trimmed = text.trim()
  if (trimmed === 'The automatic summary could not be saved. This turn can continue, but later turns may need to summarize again.') {
    return t('pelago.direct.autoSummarySaveFailed', trimmed)
  }
  if (UPSTREAM_STREAM_RESET_RE.test(trimmed)) {
    return t(
      'pelago.direct.upstreamStreamReset',
      'Upstream connection closed unexpectedly mid-stream (socket reset). Please try again.'
    )
  }
  if (UPSTREAM_HTML_RESPONSE_RE.test(trimmed)) {
    return t(
      'pelago.direct.upstreamHtmlResponse',
      'Upstream returned an HTML page instead of API JSON (possible gateway 502/auth page or wrong Base URL).'
    )
  }
  const malformedWarn = MALFORMED_SSE_WARNING_RE.exec(trimmed)
  if (malformedWarn?.[1]) {
    return t(
      'pelago.direct.malformedSseWarning',
      'Response may be incomplete: upstream stream contained {{count}} malformed data frame(s).',
      { count: Number(malformedWarn[1]) }
    )
  }
  const malformedErr = MALFORMED_SSE_ERROR_RE.exec(trimmed)
  if (malformedErr?.[1]) {
    return t(
      'pelago.direct.malformedSseError',
      'Upstream returned {{count}} malformed SSE data frame(s) that could not be parsed. Please retry.',
      { count: Number(malformedErr[1]) }
    )
  }
  if (MALFORMED_SSE_FALLBACK_RE.test(trimmed)) {
    const countMatch = /(\d+)/.exec(trimmed)
    const count = countMatch?.[1] ? Number(countMatch[1]) : 1
    if (/Response may be incomplete/i.test(trimmed)) {
      return t(
        'pelago.direct.malformedSseWarning',
        'Response may be incomplete: upstream stream contained {{count}} malformed data frame(s).',
        { count }
      )
    }
    return t(
      'pelago.direct.malformedSseError',
      'Upstream returned {{count}} malformed SSE data frame(s) that could not be parsed. Please retry.',
      { count }
    )
  }
  if (REASONING_ONLY_EMPTY_RE.test(trimmed)) {
    return t(
      'pelago.direct.reasoningOnlyEmptyResponse',
      'The model produced only reasoning tokens without a final reply. Please retry.'
    )
  }
  if (RUNAWAY_TOOL_ARGS_RE.test(trimmed)) {
    return t(
      'pelago.uxGuards.errorRunawayToolArgs',
      'Tool arguments degenerated into a repetitive loop and were stopped automatically — please retry.'
    )
  }
  if (PELAGO_TURN_FAILED_RE.test(trimmed)) {
    return t('pelago.direct.turnFailed', 'Turn failed before completion. Please retry.')
  }
  if (PELAGO_TURN_INTERRUPTED_RE.test(trimmed)) {
    return t('pelago.direct.turnInterrupted', 'Turn was interrupted before completion.')
  }
  const compactMatch = COMPACT_TOOLS_NOTICE_RE.exec(trimmed)
  if (compactMatch?.[1] && compactMatch[2] && compactMatch[3]) {
    return t(
      'pelago.direct.compactToolsNotice',
      'Compact tool mode enabled for {{model}} ({{window}} context): loaded {{count}} core tools with on-demand expansion.',
      { model: compactMatch[1], window: compactMatch[2], count: Number(compactMatch[3]) }
    )
  }
  const compactCountMatch = COMPACT_TOOLS_COUNT_NOTICE_RE.exec(trimmed)
  if (compactCountMatch?.[1] && compactCountMatch[2] && compactCountMatch[3]) {
    return t(
      'pelago.direct.compactToolsCountNotice',
      'Compact tool mode enabled for {{model}} ({{total}} tools available): loaded {{count}} core tools with on-demand expansion.',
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
      'Model "{{model}}" does not support native tool calling. Automatically switched to plain-chat mode; select a tool-capable model in Model Routing Center when you need file, web, or collaboration tools.',
      { model: fallbackMatch[1] }
    )
  }
  const chatOnlyMatch = CHAT_ONLY_CONFIGURED_RE.exec(trimmed)
  if (chatOnlyMatch?.[1]) {
    return t(
      'pelago.direct.chatOnlyConfiguredNotice',
      'Model "{{model}}" is configured or detected as chat-only (no native tool calling). Running without workspace or web tools.',
      { model: chatOnlyMatch[1] }
    )
  }
  if (OUTPUT_LIMIT_NOTICE_RE.test(trimmed)) {
    return t(
      'pelago.direct.outputLimitNotice',
      'Response reached the model output token limit and may be incomplete. Send "continue" if you want me to finish.'
    )
  }
  const localizedCompaction = localizePelagoDirectCompactionNotice(trimmed, t)
  if (localizedCompaction !== null) {
    return localizedCompaction
  }
  const a2aWait = APPROVAL_WAIT_A2A_RE.exec(trimmed)
  if (a2aWait?.[1]) {
    const peerLabel = a2aWait[2] ? `${a2aWait[1]} (${a2aWait[2]})` : a2aWait[1]
    return t(
      'pelago.direct.waitingApprovalA2aNotice',
      'Waiting for Founder approval before delegating to external A2A peer "{{peer}}". Check Home Briefing, Org Governance, or IM.',
      { peer: peerLabel }
    )
  }
  const approvalWait = localizeApprovalWaitNotice(trimmed, t)
  if (approvalWait !== null) {
    return approvalWait
  }
  const resetRetry = STREAM_RESET_RETRY_RE.exec(trimmed)
  if (resetRetry?.[1] && resetRetry[2]) {
    return t(
      'pelago.direct.streamResetRetry',
      'Model connection dropped before a reply arrived; trying again ({{attempt}}/{{total}}).',
      { attempt: resetRetry[1], total: resetRetry[2] }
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
      'The chosen model {{chosen}} is not available right now, so this chat uses {{used}} instead. Check its gateway in Model Routing Center.',
      { chosen: fallback[1], used: fallback[2] }
    )
  }
  const bgPromoted = BG_JOB_PROMOTED_RE.exec(trimmed)
  if (bgPromoted?.[1] && bgPromoted[2]) {
    return t(
      'pelago.direct.backgroundJobPromoted',
      'Promoted {{label}} to background job {{jobId}} to handle your new steering message.',
      { label: bgPromoted[1], jobId: bgPromoted[2] }
    )
  }
  const bgSettled = BG_JOB_SETTLED_RE.exec(trimmed)
  if (bgSettled?.[1] && bgSettled[2] && bgSettled[3]) {
    return bgSettled[3] === 'completed'
      ? t(
          'pelago.direct.backgroundJobCompleted',
          'Background job {{jobId}} ({{label}}) completed.',
          { jobId: bgSettled[1], label: bgSettled[2] }
        )
      : t(
          'pelago.direct.backgroundJobFailed',
          'Background job {{jobId}} ({{label}}) failed.',
          { jobId: bgSettled[1], label: bgSettled[2] }
        )
  }
  return text
}

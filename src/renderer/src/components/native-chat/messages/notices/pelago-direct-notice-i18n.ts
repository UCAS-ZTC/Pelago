// Localizes structured Pelago Direct runtime turn-notices and upstream diagnostics emitted by main (R3-4, R2-12, R2-26).
import type { Translate } from '@/i18n/use-translate'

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
const COMPACTION_SESSION_RE =
  /^Compacted (\d+) earlier session message\(s\) into a concise context summary\.$/
const COMPACTION_INTURN_RE =
  /^Compacted (\d+) earlier message\(s\) in-turn to stay within context limits\.$/
const COMPACTION_EMERGENCY_RE =
  /^Context window reached; automatically compacted (\d+) earlier message\(s\) to continue\.$/
const COMPACTION_TRIMMED_RE =
  /^Context window reached; automatically trimmed older context to continue\.$/
const APPROVAL_WAIT_A2A_RE =
  /^Waiting for Founder approval before delegating to external A2A peer "(.+?)"(?: \((.+?)\))?\. Check Home Briefing, Org Governance, or IM\.$/
const APPROVAL_WAIT_GENERIC_RE =
  /^Waiting for Founder approval \((.+?)\): (.+?)\.$/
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
  const sessionCompact = COMPACTION_SESSION_RE.exec(trimmed)
  if (sessionCompact?.[1]) {
    return t(
      'pelago.direct.compactionSessionTooltip',
      'Compacted {{count}} earlier session message(s) into a concise context summary.',
      { count: Number(sessionCompact[1]) }
    )
  }
  const inTurnCompact = COMPACTION_INTURN_RE.exec(trimmed)
  if (inTurnCompact?.[1]) {
    return t(
      'pelago.direct.compactionInTurnTooltip',
      'Compacted {{count}} earlier message(s) in-turn to stay within context limits.',
      { count: Number(inTurnCompact[1]) }
    )
  }
  const emergencyCompact = COMPACTION_EMERGENCY_RE.exec(trimmed)
  if (emergencyCompact?.[1]) {
    return t(
      'pelago.direct.compactionEmergencyTooltip',
      'Context window reached; automatically compacted {{count}} earlier message(s) to continue.',
      { count: Number(emergencyCompact[1]) }
    )
  }
  if (COMPACTION_TRIMMED_RE.test(trimmed)) {
    return t(
      'pelago.direct.compactionTrimmedTooltip',
      'Context window reached; automatically trimmed older context to continue.'
    )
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
  const genWait = APPROVAL_WAIT_GENERIC_RE.exec(trimmed)
  if (genWait?.[2]) {
    return t(
      'pelago.direct.waitingApprovalNotice',
      'Waiting for Founder approval before executing: {{summary}} (open Home Briefing or Org Governance to review and approve).',
      { summary: genWait[2] }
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

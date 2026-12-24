// Localizes structured Pelago Direct runtime turn-notices emitted by main (R3-4).
import type { Translate } from '@/i18n/use-translate'

const COMPACT_TOOLS_NOTICE_RE =
  /^Compact tool mode enabled for (.+?) \((.+?) context\): loaded (\d+) core tools with on-demand expansion\.$/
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

export function localizePelagoDirectTurnNotice(text: string, t: Translate): string {
  const compactMatch = COMPACT_TOOLS_NOTICE_RE.exec(text)
  if (compactMatch?.[1] && compactMatch[2] && compactMatch[3]) {
    return t(
      'pelago.direct.compactToolsNotice',
      'Compact tool mode enabled for {{model}} ({{window}} context): loaded {{count}} core tools with on-demand expansion.',
      { model: compactMatch[1], window: compactMatch[2], count: Number(compactMatch[3]) }
    )
  }
  const fallbackMatch = PLAIN_CHAT_FALLBACK_RE.exec(text)
  if (fallbackMatch?.[1]) {
    return t(
      'pelago.direct.plainChatFallbackNotice',
      'Model "{{model}}" does not support native tool calling. Automatically switched to plain-chat mode; select a tool-capable model in Model Routing Center when you need file, web, or collaboration tools.',
      { model: fallbackMatch[1] }
    )
  }
  const chatOnlyMatch = CHAT_ONLY_CONFIGURED_RE.exec(text)
  if (chatOnlyMatch?.[1]) {
    return t(
      'pelago.direct.chatOnlyConfiguredNotice',
      'Model "{{model}}" is configured or detected as chat-only (no native tool calling). Running without workspace or web tools.',
      { model: chatOnlyMatch[1] }
    )
  }
  if (OUTPUT_LIMIT_NOTICE_RE.test(text)) {
    return t(
      'pelago.direct.outputLimitNotice',
      'Response reached the model output token limit and may be incomplete. Send "continue" if you want me to finish.'
    )
  }
  const sessionCompact = COMPACTION_SESSION_RE.exec(text)
  if (sessionCompact?.[1]) {
    return t(
      'pelago.direct.compactionSessionTooltip',
      'Compacted {{count}} earlier session message(s) into a concise context summary.',
      { count: Number(sessionCompact[1]) }
    )
  }
  const inTurnCompact = COMPACTION_INTURN_RE.exec(text)
  if (inTurnCompact?.[1]) {
    return t(
      'pelago.direct.compactionInTurnTooltip',
      'Compacted {{count}} earlier message(s) in-turn to stay within context limits.',
      { count: Number(inTurnCompact[1]) }
    )
  }
  const emergencyCompact = COMPACTION_EMERGENCY_RE.exec(text)
  if (emergencyCompact?.[1]) {
    return t(
      'pelago.direct.compactionEmergencyTooltip',
      'Context window reached; automatically compacted {{count}} earlier message(s) to continue.',
      { count: Number(emergencyCompact[1]) }
    )
  }
  if (COMPACTION_TRIMMED_RE.test(text)) {
    return t(
      'pelago.direct.compactionTrimmedTooltip',
      'Context window reached; automatically trimmed older context to continue.'
    )
  }
  const a2aWait = APPROVAL_WAIT_A2A_RE.exec(text)
  if (a2aWait?.[1]) {
    const peerLabel = a2aWait[2] ? `${a2aWait[1]} (${a2aWait[2]})` : a2aWait[1]
    return t(
      'pelago.direct.waitingApprovalA2aNotice',
      'Waiting for Founder approval before delegating to external A2A peer "{{peer}}". Check Home Briefing, Org Governance, or IM.',
      { peer: peerLabel }
    )
  }
  const genWait = APPROVAL_WAIT_GENERIC_RE.exec(text)
  if (genWait?.[2]) {
    return t(
      'pelago.direct.waitingApprovalNotice',
      'Waiting for Founder approval before executing: {{summary}} (open Home Briefing or Org Governance to review and approve).',
      { summary: genWait[2] }
    )
  }
  return text
}

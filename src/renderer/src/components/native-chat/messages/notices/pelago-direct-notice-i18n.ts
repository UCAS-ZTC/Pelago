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
  return text
}

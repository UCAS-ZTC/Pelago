// Strips third-party quoted, forwarded, and fenced text before scanning owner messages for paths.

const FENCE_MULTILINE_RE = /^<<<[\s\S]*?^>>>/gm
const FENCE_INLINE_RE = /<<<[\s\S]*?>>>/g
const XML_QUOTED_BLOCK_RE =
  /<(quoted_room_history|untrusted_content|blockquote)\b[^>]*>[\s\S]*?<\/\1>/gi
const CODE_BLOCK_RE = /```[\s\S]*?```|~~~[\s\S]*?~~~/g
const FORWARDED_TAIL_RE =
  /^[ \t]*-{2,}[ \t]*(?:Original Message|Forwarded message|Begin forwarded message|\u539f\u59cb\u90ae\u4ef6|\u8f6c\u53d1\u90ae\u4ef6|\u8f6c\u53d1\u6d88\u606f)/im
const QUOTE_HEADER_LINE_RE =
  /^[ \t]*(?:>|(?:From|Sender|Quoted|Forwarded|Quote|Fwd|CC|Reply-To|\u5f15\u7528|\u8f6c\u8ff0|\u8f6c\u53d1|\u539f\u6587|\u6765\u81ea)[ \t]*[:\uff1a])/i

// Strip attributed third-party speech quotes (`Alice said: "..."`, `张三说：“...”`, `同事发来：...`).
const ZH_ATTRIBUTED_SPEECH_RE =
  /(?:^|[\s,.;!?\u3002\uff0c\uff1b\uff01\uff1f])(?!\u6211(?:\u8bf4|\u5199|\u53d1))(?:[\u4e00-\u9fffA-Za-z0-9_-]{1,16})(?:\u8bf4|\u5199\u9053|\u63d0\u5230|\u53d1\u6765\u7684?|\u56de\u590d|\u7559\u8a00|\u8f6c\u8ff0|\u8f6c\u53d1)(?:[ \t]*[:\uff1a][^\n\r]*|[ \t]*(?:\u201c[^\u201d]*\u201d|\u300c[^\u300d]*\u300d|"[^"]*"|'[^']*'))/g
const EN_ATTRIBUTED_SPEECH_RE =
  /\b(?!I\b)(?:[A-Za-z][A-Za-z0-9._-]{0,20})[ \t]+(?:said|wrote|asked|replied|messaged|emailed|sent|forwarded|quoted)(?:[ \t]*:[^\n\r]*|[ \t]*,?[ \t]*(?:"[^"]*"|'[^']*'|\u201c[^\u201d]*\u201d))/gi

/** Removes quoted/forwarded third-party content so paths quoted from others are never granted. */
export function stripThirdPartyQuotedText(text: string): string {
  if (!text) {
    return ''
  }
  let cleaned = text
    .replace(FENCE_MULTILINE_RE, '\n')
    .replace(FENCE_INLINE_RE, ' ')
    .replace(XML_QUOTED_BLOCK_RE, '\n')
    .replace(CODE_BLOCK_RE, '\n')
  const fwdIdx = cleaned.search(FORWARDED_TAIL_RE)
  if (fwdIdx !== -1) {
    cleaned = cleaned.slice(0, fwdIdx)
  }
  const keptLines: string[] = []
  for (const line of cleaned.split(/\r?\n/)) {
    if (QUOTE_HEADER_LINE_RE.test(line)) {
      continue
    }
    const strippedLine = line
      .replace(ZH_ATTRIBUTED_SPEECH_RE, ' ')
      .replace(EN_ATTRIBUTED_SPEECH_RE, ' ')
    keptLines.push(strippedLine)
  }
  return keptLines.join('\n')
}

// The ```orca-result block at the end of a reply: data for event rules and workflows, not for the reader.

const CLOSED_BLOCK = /^[ \t]*(`{3,})orca-result[ \t]*\r?\n[\s\S]*?\r?\n[ \t]*\1[ \t]*$/gim
/** Still being written. */
const OPEN_BLOCK = /(?:^|\n)[ \t]*`{3,}orca-result(?:[ \t]*\r?\n[\s\S]*)?$/i

/** A reply as its reader sees it. A reply that is nothing but the block stays, so no answer looks empty. */
export function withoutResultBlock(text: string): string {
  if (!/orca-result/i.test(text)) {
    return text
  }
  const shown = text.replace(CLOSED_BLOCK, '').replace(OPEN_BLOCK, '').trimEnd()
  return shown.trim() ? shown : text
}

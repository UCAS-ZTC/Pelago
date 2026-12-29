// Reads back the parts of a message Pelago wrote for an agent: text between fence markers and file lists.
import type { PelagoWorkNoticeKind } from './pelago-work-notice'

export type PelagoNoticeText = {
  kind: PelagoWorkNoticeKind
  /** Whom it is from, in order, each once. */
  names: string[]
  /** Its words for a person, as Markdown. */
  text: string
}

const FENCE_RE = /^\s*(<{3,})$/

/** The text `fenceQuotedText` wrapped, opened at `lines[start]`; a shortened message may end inside it. */
export function readFence(
  lines: readonly string[],
  start: number
): { text: string; next: number } | null {
  const open = FENCE_RE.exec(lines[start] ?? '')?.[1]
  if (!open) {
    return null
  }
  const close = '>'.repeat(open.length)
  let end = start + 1
  while (end < lines.length && lines[end]!.trim() !== close) {
    end += 1
  }
  return { text: lines.slice(start + 1, end).join('\n').trim(), next: end + 1 }
}

/** The first fenced text at or after `start`. */
export function nextFence(
  lines: readonly string[],
  start: number
): { text: string; next: number } | null {
  for (let index = start; index < lines.length; index += 1) {
    const fence = readFence(lines, index)
    if (fence) {
      return fence
    }
  }
  return null
}

export function quotedCode(text: string): string {
  const longest = Math.max(0, ...[...text.matchAll(/`+/g)].map((run) => run[0].length))
  const fence = '`'.repeat(Math.max(3, longest + 1))
  return `${fence}\n${text}\n${fence}`
}

/** One bold line: names and titles keep their own stars and marks as they were written. */
export function boldLine(text: string): string {
  return `**${text.replace(/[*_`\\]/g, '\\$&')}**`
}

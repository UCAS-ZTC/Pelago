// Finds lines in a company's or a department's notes, and says what an answer leaves out of them.
import { scoreSharedMemoryLineMatch } from '../../shared/text/cjk-tokenizer'

/** As long as one saved note may be: a note is found whole. */
const MAX_LINE_CHARS = 2_000

export function searchRawSharedMemory(
  raw: { memory: string | null; topics?: readonly { name: string; content: string | null }[] },
  query: string
): { file: string; line: number; text: string }[] {
  const trimmed = query.trim()
  if (!trimmed) { return [] }
  const scored: { file: string; line: number; text: string; score: number; order: number }[] = []
  let order = 0
  const scan = (file: string, content: string | null): void => {
    if (!content) { return }
    const lines = content.split(/\r?\n/)
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i]!
      const score = scoreSharedMemoryLineMatch(line, trimmed)
      if (score > 0) {
        scored.push({ file, line: i + 1, text: line.trim().slice(0, MAX_LINE_CHARS), score, order: order++ })
      }
    }
  }
  scan('MEMORY.md', raw.memory)
  for (const topic of raw.topics ?? []) { scan(`memory/${topic.name}`, topic.content) }
  scored.sort((a, b) => b.score - a.score || a.order - b.order)
  return scored.slice(0, 25).map(({ file, line, text }) => ({ file, line, text }))
}

/** What an answer leaves out of a long memory, and how to get at it. */
export const restOfMemory = (text: string): { truncated: boolean; note?: string } =>
  text.length > 12_000
    ? { truncated: true, note: `${text.length - 12_000} more characters follow. Give words in \`query\` to find the lines you need in the whole of it.` }
    : { truncated: false }

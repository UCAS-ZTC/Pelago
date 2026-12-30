// Parser for Pelago's own async model-subtask wake messages, so chats show them as system/subtask
// updates rather than text typed by the owner.
import { nextFence, type PelagoNoticeText } from './pelago-notice-text'

/** Host-only `memorySource` written on async model subtask completion/restart wakes. */
export const MODEL_SUBRUN_UPDATE_SOURCE = 'Model subtask update'

const SUBRUN_HEADER_RE =
  /^\[Pelago Model Subtask Update \u00b7 (completed|failed|timeout|mixed|restarted) \u00b7 ([^\]]+)\]/

export function readModelSubrunNotice(text: string): PelagoNoticeText | null {
  const lines = text.split('\n')
  const header = SUBRUN_HEADER_RE.exec(lines[0] ?? '')
  if (!header) {
    return null
  }
  const outcome = header[1]!
  const label = header[2]!.trim()
  const kind = outcome === 'completed' ? 'result' : 'unfinished'
  const blocks: string[] = []
  let idx = 1
  while (idx < lines.length) {
    const line = lines[idx]!
    if (line.startsWith('Subtask ')) {
      blocks.push(line)
      idx += 1
      continue
    }
    if (/^<{3,}$/.test(line)) {
      const fence = nextFence(lines, idx)
      if (fence) {
        if (fence.text) {
          blocks.push(fence.text)
        }
        idx = fence.next
        continue
      }
    }
    idx += 1
  }
  return {
    kind,
    names: label ? [label] : [],
    text: blocks.join('\n\n') || label
  }
}

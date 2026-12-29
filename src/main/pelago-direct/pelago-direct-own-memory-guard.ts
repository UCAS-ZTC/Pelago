// An employee that rewrites its whole MEMORY.md easily leaves a line out. Lines lost that way are put back
// when the turn ends, so say it at once: otherwise it tells the owner that something is forgotten when it is not.
import { botMemoryChange } from '../../shared/bot-memory-lines'
import type { DirectWorkspaceBridge } from './workspace-bridge/direct-workspace-bridge'

const MAX_LISTED = 10

const slashed = (path: string): string => path.trim().replace(/\\/g, '/').replace(/^\.\//, '')

/** Why this write to the employee's own memory is refused; null when it loses nothing. */
export async function memoryRewriteRefusal(
  input: { path: string; content: string; home: string; isBotHomeSession?: boolean },
  bridge: Pick<DirectWorkspaceBridge, 'readTextFile'>
): Promise<string | null> {
  const own = `${slashed(input.home).replace(/\/$/, '')}/MEMORY.md`.toLowerCase()
  const path = slashed(input.path).toLowerCase()
  if (!input.isBotHomeSession || (path !== 'memory.md' && path !== own)) {
    return null
  }
  const now = await bridge.readTextFile('MEMORY.md').catch(() => null)
  const lost = now ? botMemoryChange(now.text, input.content).removed : []
  if (lost.length === 0) {
    return null
  }
  return [
    'Nothing was written: the new text leaves out these lines that are in MEMORY.md now:',
    ...lost.slice(0, MAX_LISTED).map(({ line }) => line),
    ...(lost.length > MAX_LISTED ? [`(${lost.length - MAX_LISTED} more)`] : []),
    'Add or change single lines with edit_file. To forget a line on purpose, call edit_file with that line as old_text and an empty new_text.'
  ].join('\n')
}

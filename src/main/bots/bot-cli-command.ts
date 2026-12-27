// Zero-dependency leaf for the bot CLI command prefix & memory index cap (prevents circular module init).
import { BOT_MEMORY_INDEX_LINE_CAP, loadedBotMemoryLines } from '../../shared/bot-memory-lines'
import { ORCA_CLI_SHELL_LAUNCHER } from '../../shared/cli/orca-cli-display-command'

// Windows shells don't expand the launcher's form; prefer the Pelago CLI shim.
export const BOT_ORCA_CLI =
  process.platform === 'win32' ? 'pelago' : ORCA_CLI_SHELL_LAUNCHER

/** Keeps the first `cap` lines and says how many were left out. */
export function capBotMemoryIndex(text: string, cap = BOT_MEMORY_INDEX_LINE_CAP): string {
  const { lines, omitted } = loadedBotMemoryLines(text, cap)
  return omitted === 0
    ? lines.join('\n')
    : [
        ...lines,
        `(${omitted} more ${omitted === 1 ? 'line' : 'lines'} in MEMORY.md not loaded)`
      ].join('\n')
}

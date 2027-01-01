// Why a tool server's program ended, from what it wrote on its error output.
const KEPT_LINES = 40
const SAYS_WHY = /\b(?:error|cannot|can't|not found|not recognized|failed|fatal|exception|missing|required|refused)\b/i
/** Lines of `npm` that name a code or a log file, not the reason. */
const SAYS_NOTHING = /complete log of this run|^npm (?:error|ERR!) (?:code|errno|path|syscall)\b/i

export function createChildWords(): { note: (line: string) => void; reason: () => string | null } {
  const lines: string[] = []
  return {
    note: (line) => {
      if (lines.length < KEPT_LINES) {
        lines.push(line)
      }
    },
    reason: () => lines.find((line) => SAYS_WHY.test(line) && !SAYS_NOTHING.test(line)) ?? lines.at(-1) ?? null
  }
}

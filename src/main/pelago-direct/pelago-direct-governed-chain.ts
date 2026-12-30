// `pelago bot shared-soul set ...; pelago bot dept create ...`: commands joined in one line are judged one by one.
import type { DirectReadScope } from './pelago-direct-plain-read'
import { ownCliReadFiles } from './pelago-direct-own-cli-read'
import { splitReadOnlyChain } from './pelago-direct-readonly-chain'

const OWN_CLI_RE = /^(?:pelago|orca|orca-dev)\s/

/** The commands of such a line when all are Pelago's own; null for one command alone or anything else in it. */
export function splitOwnCliChain(command: string): string[] | null {
  const parts = splitReadOnlyChain(command)
  return parts && parts.length > 1 && parts.every((part) => OWN_CLI_RE.test(part)) ? parts : null
}

/** What every part of the line opens; null as soon as one part may not run by itself. */
export function judgeOwnCliChain<T extends { opens: string[]; strictModeAllowed: boolean }>(
  command: string,
  scope: DirectReadScope,
  judge: (part: string) => T | null
): { opens: string[]; strictModeAllowed: boolean } | null {
  const parts = splitOwnCliChain(command)
  if (!parts) {
    return null
  }
  const opens: string[] = []
  let strictModeAllowed = true
  for (const part of parts) {
    const seen = ownCliReadFiles(part, scope)
    const verdict = seen ? { opens: seen, strictModeAllowed: true } : judge(part)
    if (!verdict) {
      return null
    }
    opens.push(...verdict.opens)
    strictModeAllowed &&= verdict.strictModeAllowed
  }
  return { opens, strictModeAllowed }
}

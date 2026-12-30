// Programs an employee can run on whose requests Pelago answers by the company's rules: the owner gets the same
// sheet, in the chat and in every list, and the employee can answer one as a manager.
import type { BotAgent } from '../bots/bot-agent-ids'

const GOVERNED_ENGINES: ReadonlySet<string> = new Set<BotAgent>([
  'pelago-direct',
  'antigravity',
  'codex'
])

/** False: the program asks in the chat, in its own words, and its calls are not Pelago's to answer. */
export function asksBySheet(agent: string): boolean {
  return GOVERNED_ENGINES.has(agent)
}

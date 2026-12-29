// Orca's Tools and Rules a running bot chat should have, with the bot's name, against what its
// provider context holds. The block is the host's own: a newer build's reaches a chat on its first
// turn under that build, and a rename on the next turn of each chat.

import type { StructuredAgentSessionTurnContextPlan } from '../native-chat/agent-session-wire/structured-agent-session-turn-context'
import { botTurnFingerprint as fingerprint } from './bot-turn-memory-update'
import { botNameLine } from './bot-preamble'

// Bumped when stored keys stop vouching for contexts; v2: resumed Claude kept its first prompt.
const KEY_VERSION = 'v2'

/** What an update sends: the launch prompt's name line, then the block. */
const rulesText = ({ block, name }: { block: string; name: string }): string =>
  `${botNameLine(name)}\n\n${block}`

/** The key a session's receipt stores for what an update sends. */
export const botRulesKey = (rules: { block: string; name: string }): string =>
  fingerprint(`${KEY_VERSION}\n${rulesText(rules)}`)

/** Fingerprints of SOUL.md and MEMORY.md as the agent holds them; null: unknown. */
export type BotHeldFiles = { soul: string | null; memory: string | null }

// The record keeps 256 characters: the rules' whole key, this much of each file's, and the shared notes' part
// (`ztc-shared-turn-receipt.ts`).
const FILE_KEY_CHARS = 24
const UNKNOWN_FILE = '-'

/** The receipt for one provider context: its rules, then its files, so a resume after a restart sends only what
 *  changed. An agent that rebuilds its prompt reads the files at each start and needs no word of them. */
function receiptKey(rules: BotTurnRules, files: BotHeldFiles): string {
  const file = (held: string | null): string =>
    held === null || rules.contextLost ? UNKNOWN_FILE : held.slice(0, FILE_KEY_CHARS)
  const key = botRulesKey(rules)
  return rules.rebuilt ? key : [key, file(files.soul), file(files.memory)].join(':')
}

const rulesPart = (recorded: string | null): string | null => recorded?.split(':')[0] ?? null

/** What a receipt says of the files, against `now`: the same fingerprint when unchanged, one that differs when not,
 *  null when the receipt (an older version's, or none) does not say. */
export function botFilesHeld(recorded: string | null, now: BotHeldFiles): BotHeldFiles {
  const [, soul, memory] = recorded?.split(':') ?? []
  const held = (known: string | undefined, current: string | null): string | null =>
    !known || known === UNKNOWN_FILE ? null : current?.startsWith(known) ? current : known
  return { soul: held(soul, now.soul), memory: held(memory, now.memory) }
}

const COPY =
  '[Orca rules update: your name and the Tools and Rules below replace the earlier ones in your instructions; nothing else changes.]'

/** What a launch knows of the block. */
export type BotLaunchedRules = {
  /** The Tools and Rules this host renders for the session's agent. */
  block: string
  /** The bot's name the launch prompt states. */
  name: string
  /** Whether the launch gave the agent `block` (a fresh context, or one that rebuilds its prompt). */
  delivered: boolean
  /** The session's receipt: the key its context was confirmed to hold; null: unknown. */
  recorded: string | null
  /** Whether the agent rebuilds its prompt on every start, resumed or not. */
  rebuilt: boolean
}

export type BotTurnRules = {
  block: string
  /** The bot's name as of the latest turn, or the launch's. */
  name: string
  /** The key the agent holds, as far as Orca knows; null: unknown, so the next turn sends it. */
  held: string | null
  /** The session's receipt as this host last knew it. */
  recorded: string | null
  rebuilt: boolean
  /** Whether the record dropped its receipt since launch (a rewind): the files may be gone from the context too, so
   *  the next resume sends them. */
  contextLost: boolean
}

export function botLaunchedTurnRules(launch: BotLaunchedRules): BotTurnRules {
  const { block, name, delivered, recorded, rebuilt } = launch
  const held = delivered ? botRulesKey(launch) : rulesPart(recorded)
  return { block, name, held, recorded, rebuilt, contextLost: false }
}

/** What a confirmed open records: the key, and whether any context it opens was given it. */
export function botLaunchedInstructions(
  rules: BotTurnRules,
  files: BotHeldFiles
): { key: string; rebuilt: boolean } {
  return { key: receiptKey(rules, files), rebuilt: rules.rebuilt }
}

/** `plan` with the block put first when the agent may not hold it, or only its receipt owed when the
 *  launch gave it. At least once: only a written receipt moves `held`, so an unwritten one (a crash,
 *  a takeover) sends the block again. */
export function withBotRulesUpdate(
  known: BotTurnRules,
  /** The record's receipt now; when it moved from what this host knew (a rewind dropped it, an
   *  open set it), it is what the agent's context holds. */
  held: string | null | undefined,
  plan: StructuredAgentSessionTurnContextPlan | null,
  /** The files as the agent holds them once it took this turn. */
  files: BotHeldFiles,
  keep: (rules: BotTurnRules) => void
): StructuredAgentSessionTurnContextPlan | null {
  const moved = held !== undefined && held !== known.recorded
  const rules = moved
    ? { ...known, held: rulesPart(held), recorded: held, contextLost: known.contextLost || held === null }
    : known
  if (moved) {
    keep(rules)
  }
  const rulesKey = botRulesKey(rules)
  const key = receiptKey(rules, files)
  const send = rules.held !== rulesKey
  if (!send && rules.recorded === key) {
    return plan
  }
  return {
    ...plan,
    text: [
      ...(send ? [`${COPY}\n\n${rulesText(rules)}`] : []),
      ...(plan?.text ? [plan.text] : [])
    ].join('\n\n'),
    instructionsKey: key,
    given: (receipt) => {
      plan?.given(receipt)
      if (receipt.instructionsRecorded) {
        keep({ ...rules, held: rulesKey, recorded: key })
      }
    }
  }
}

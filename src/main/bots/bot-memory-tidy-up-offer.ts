// Memory upkeep's initial offering rule: agents that already had Tidy-up before every agent got it
// stay fixed here so adding new Look around agents never alters Tidy-up scheduling.
import type { Bot } from '../../shared/bot-types'
import type { BotTidyUpState } from './bot-memory-tidy-up'

const ORIGINAL_TIDY_UP_AGENTS: ReadonlySet<string> = new Set(['claude', 'codex', 'pelago-direct'])

/** Until every agent could tidy, only the original Look around agents could; a bot on another agent
 *  that never set Tidy-up is offered it now, so its first run waits for the next night instead of
 *  catching up at once. Null when it needs no stamp. */
export function tidyUpOfferedNow(
  bot: Pick<Bot, 'agent' | 'tidyUp'>,
  state: BotTidyUpState,
  now: number
): BotTidyUpState | null {
  const offered =
    ORIGINAL_TIDY_UP_AGENTS.has(bot.agent) ||
    bot.tidyUp !== undefined ||
    state.offeredAt !== undefined
  return offered || state.runs.length > 0 ? null : { ...state, offeredAt: now }
}

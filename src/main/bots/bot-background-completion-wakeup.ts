// Agents checked to start a later turn when background work they started finishes after the turn
// ends (Claude's task notifications; the ACP dialects declaring `reactiveWakeups`; Grok's own
// task-completed turn, recorded in acp/fixtures/s6-background.jsonl). Codex and Pelago Direct do not by themselves;
// there Pelago starts the turn (pelago-tools/background). Any other agent is unproven, so bot copy makes it no promise.
import type { BotAgent } from '../../shared/bot-types'

const BACKGROUND_COMPLETION_STARTS_TURN: ReadonlySet<BotAgent> = new Set([
  'claude',
  'antigravity',
  'codex',
  'pelago-direct',
  'qwen-code',
  'codebuddy',
  'grok'
])

export function botBackgroundCompletionStartsTurn(agent: BotAgent): boolean {
  return BACKGROUND_COMPLETION_STARTS_TURN.has(agent)
}

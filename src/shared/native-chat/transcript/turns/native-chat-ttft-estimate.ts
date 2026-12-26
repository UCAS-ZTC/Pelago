// Slow-model TTFT silence context-token estimate formatting and display threshold helpers.
import type { NativeChatMessage } from '../../native-chat-types'

/** Elapsed seconds of TTFT silence before displaying the estimated context token size. */
export const TTFT_SILENCE_THRESHOLD_SECONDS = 10

/** Formats an estimated context token count concisely (e.g. `21.8K`, `850`, `1.05M`). */
export function formatEstimatedContextTokenCount(tokens: number): string {
  if (!Number.isFinite(tokens) || tokens <= 0) {
    return ''
  }
  if (tokens < 1_000) {
    return `${Math.round(tokens)}`
  }
  if (tokens < 1_000_000) {
    return `${(tokens / 1_000).toFixed(1)}K`
  }
  return `${(tokens / 1_000_000).toFixed(2)}M`
}

/**
 * Reports whether the working-status bar should show the pre-first-token context token estimate.
 * Only shown while active, waiting before the first token arrives, after >10s of TTFT silence,
 * and with a positive estimated context size.
 */
export function shouldShowTtftContextEstimate(args: {
  active: boolean
  awaitingFirstToken: boolean
  elapsedSeconds: number
  estimatedContextTokens: number | null | undefined
}): boolean {
  return (
    args.active &&
    args.awaitingFirstToken &&
    args.elapsedSeconds > TTFT_SILENCE_THRESHOLD_SECONDS &&
    typeof args.estimatedContextTokens === 'number' &&
    Number.isFinite(args.estimatedContextTokens) &&
    args.estimatedContextTokens > 0
  )
}

/**
 * Returns true once the live turn has produced any assistant prose, reasoning, or tool activity
 * (meaning TTFT silence has ended).
 */
export function liveTurnHasFirstOutput(
  messages: readonly Pick<NativeChatMessage, 'role'>[],
  turnKeys: readonly (string | undefined)[],
  liveTurnKey: string | undefined,
  thinking: boolean
): boolean {
  if (thinking) {
    return true
  }
  if (liveTurnKey === undefined) {
    return false
  }
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    if (turnKeys[i] !== liveTurnKey) {
      continue
    }
    const msg = messages[i]
    if (!msg || msg.role === 'user') {
      continue
    }
    if (msg.role === 'assistant' || msg.role === 'reasoning') {
      return true
    }
  }
  return false
}

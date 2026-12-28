// Translates recurring backend delegation system notices (watchdog stall, bot paused, fail-fast cancel).
import type { Translate } from '@/i18n/use-translate'

export function formatLocalizedDelegationNote(
  t: Translate,
  message: string | null | undefined
): string {
  if (!message) {
    return ''
  }
  const trimmed = message.trim()
  const paused = /^(?:Subordinate\s+)?([\s\S]+?)\s+was paused\.$/.exec(trimmed)
  if (paused) {
    return t('ztc.org.delegation.systemError.botPaused', '{{bot}} was paused.', {
      bot: paused[1]!
    })
  }
  const stalled = /^No progress for (\d+) minutes? \(timeout (\d+)m\)\.$/.exec(trimmed)
  if (stalled) {
    return t(
      'ztc.org.delegation.systemError.stalled',
      'No progress for {{elapsed}} min (alert after {{timeout}} min).',
      { elapsed: stalled[1]!, timeout: stalled[2]! }
    )
  }
  const failFast = /^Batch fail-fast circuit-breaker triggered by ([^:]+):\s*([\s\S]*)$/.exec(
    trimmed
  )
  if (failFast) {
    const reason = failFast[2]!.trim()
    return t(
      'ztc.org.delegation.systemError.failFastCanceled',
      'Canceled because another task in the batch failed ({{triggerId}}): {{reason}}',
      { triggerId: failFast[1]!.trim(), reason }
    )
  }
  return message
}

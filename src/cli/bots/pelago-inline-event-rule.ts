// Parses inline flags (`--name`, `--on`, `--wake-bot`, `--prompt`, `--when`) into an event rule upsert spec.
import { getOptionalStringFlag } from '../arguments/flags'
import { RuntimeClientError } from '../runtime/connection/types'

export function buildInlineEventRuleSpec(
  flags: Map<string, string | boolean>
): Record<string, unknown> {
  const name = getOptionalStringFlag(flags, 'name')?.trim()
  const onRaw = getOptionalStringFlag(flags, 'on')?.trim()
  const wakeBot = getOptionalStringFlag(flags, 'wake-bot')?.trim()
  const prompt = getOptionalStringFlag(flags, 'prompt')?.trim()
  if (!name || !onRaw || !wakeBot || !prompt) {
    throw new RuntimeClientError(
      'invalid_argument',
      'Provide --file <rule.json|-> OR inline flags: --name <str> --on <event_types> --wake-bot <bot|$manager|$chief> --prompt <template>'
    )
  }
  const id = getOptionalStringFlag(flags, 'id')?.trim()
  const description = getOptionalStringFlag(flags, 'description')?.trim()
  const whenRaw = getOptionalStringFlag(flags, 'when')?.trim()
  let when: Record<string, unknown> | undefined
  if (whenRaw) {
    const eqIdx = whenRaw.indexOf('=')
    if (eqIdx <= 0) {
      throw new RuntimeClientError('invalid_argument', '--when must be in path=value format.')
    }
    const rawVal = whenRaw.slice(eqIdx + 1).trim()
    const value =
      rawVal === 'true'
        ? true
        : rawVal === 'false'
          ? false
          : Number.isFinite(Number(rawVal)) && rawVal !== ''
            ? Number(rawVal)
            : rawVal
    when = { path: whenRaw.slice(0, eqIdx).trim(), op: '=', value }
  }
  return {
    ...(id ? { id } : {}),
    name,
    ...(description ? { description } : {}),
    eventTypes: onRaw
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean),
    routes: [
      {
        id: 'route-1',
        name: `Wake ${wakeBot}`,
        ...(when ? { when } : {}),
        action: { kind: 'wake_bot', botId: wakeBot, promptTemplate: prompt, target: 'chat' }
      }
    ]
  }
}

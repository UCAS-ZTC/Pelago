// Commands whose change the host itself judges, so that asking about the command would ask twice.
//
// Event rules: `pelago event rules upsert|toggle|remove`. The host lets a manager change what stays within their
// people, and puts everything else before the owner as one request in plain words.
//
// An employee's own schedule: `pelago automations create|edit|remove|run|cancel-run` for themselves. The host
// refuses an employee's session any automation that is not theirs, so what is checked here is that the
// command does nothing beyond that: no program to run first, no other place for the result, no outside event.
import type { GovernedFlagSpec, GovernedParsedToken } from './pelago-direct-worker-command'

type ValidateFlags = (
  tokens: readonly GovernedParsedToken[],
  startIdx: number,
  spec: GovernedFlagSpec,
  allowHelp?: boolean
) => boolean

const SCHEDULE_FLAGS = [
  '--name',
  '--prompt',
  '--trigger',
  '--schedule',
  '--time',
  '--day',
  '--timezone',
  '--by',
  '--in',
  '--runs-in',
  '--results-to',
  '--item',
  '--max-run-cost',
  '--max-daily-cost',
  '--max-duration',
  '--reason'
]
const SWITCHES = ['--json', '--once', '--enabled', '--disabled', '--prevent-overlap', '--no-prevent-overlap', '--trial']

const SPECS: Readonly<Record<string, GovernedFlagSpec>> = {
  create: { valueFlags: new Set([...SCHEDULE_FLAGS, '--bot']), boolFlags: new Set(SWITCHES) },
  edit: { valueFlags: new Set([...SCHEDULE_FLAGS, '--id']), boolFlags: new Set(SWITCHES) },
  remove: { valueFlags: new Set(['--id']), boolFlags: new Set(['--json']) },
  run: { valueFlags: new Set(['--id']), boolFlags: new Set(['--json', '--allow-overlap']) },
  'cancel-run': { valueFlags: new Set(['--id', '--run']), boolFlags: new Set(['--json']) },
  'trial-accept': { valueFlags: new Set(['--id']), boolFlags: new Set(['--json']) }
}

const EVENT_RULE_SPECS: Readonly<Record<string, GovernedFlagSpec>> = {
  // Not `--file`: it reads a file no one has looked at.
  upsert: {
    valueFlags: new Set(['--name', '--on', '--wake-bot', '--prompt', '--when', '--cooldown', '--id', '--reason']),
    boolFlags: new Set(['--json'])
  },
  toggle: { valueFlags: new Set(['--id', '--enabled', '--reason']), boolFlags: new Set(['--json']) },
  remove: { valueFlags: new Set(['--id', '--reason']), boolFlags: new Set(['--json']) }
}

const AUTOMATION_ID_RE = /^[A-Za-z0-9][A-Za-z0-9-]{3,63}$/

function valuesOf(tokens: readonly GovernedParsedToken[], flags: readonly string[]): string[] {
  return tokens.flatMap(({ text }, index) => {
    const flag = flags.find((name) => text === name || text.startsWith(`${name}=`))
    return flag === undefined
      ? []
      : [text === flag ? (tokens[index + 1]?.text ?? '') : text.slice(flag.length + 1)]
  })
}

/** Four times an hour at most: each run costs model use, and nobody was asked. */
function runsOftenerThanFourTimesAnHour(triggers: readonly string[]): boolean {
  const parts = triggers.flatMap((entry) => entry.split('|').map((part) => part.trim()).filter(Boolean))
  let hourlyCount = 0
  for (const part of parts) {
    const fields = part.split(/\s+/)
    if (fields.length !== 5) {
      continue
    }
    const minute = fields[0]!
    const hour = fields[1]!
    const step = /^\*\/(\d{1,2})$/.exec(minute)
    if (step ? Number(step[1]) < 15 : !/^\d{1,2}(?:,\d{1,2}){0,3}$/.test(minute)) {
      return true
    }
    if (hour === '*') {
      hourlyCount += 1
    }
  }
  return hourlyCount > 4
}

/** `tokens` start with the CLI's name and `automations`. */
export function matchGovernedOwnAutomationCommand(
  tokens: readonly GovernedParsedToken[],
  validateFlags: ValidateFlags
): boolean {
  const action = tokens[2]!.text
  const spec = Object.hasOwn(SPECS, action) ? SPECS[action]! : null
  if (!spec) {
    return false
  }
  const id = action === 'create' ? undefined : tokens[3]
  const idIsWord = id !== undefined && !id.text.startsWith('-')
  if (idIsWord && !AUTOMATION_ID_RE.test(id.text)) {
    return false
  }
  return (
    validateFlags(tokens, idIsWord ? 4 : 3, spec, true) &&
    valuesOf(tokens, ['--results-to']).every((place) => place === 'chat' || place === 'none') &&
    !runsOftenerThanFourTimesAnHour(valuesOf(tokens, ['--trigger', '--schedule']))
  )
}

/** `tokens` start with the CLI's name, `event` and `rules`. */
export function matchGovernedEventRuleCommand(
  tokens: readonly GovernedParsedToken[],
  validateFlags: ValidateFlags
): boolean {
  const action = tokens[3]
  const spec =
    tokens[2]!.text === 'rules' && action && !action.wasQuoted && Object.hasOwn(EVENT_RULE_SPECS, action.text)
      ? EVENT_RULE_SPECS[action.text]!
      : null
  const id = tokens[4]
  const idIsWord = action?.text !== 'upsert' && id !== undefined && !id.text.startsWith('-')
  return (
    spec !== null &&
    (!idIsWord || /^[A-Za-z0-9][\w-]{1,79}$/.test(id.text)) &&
    validateFlags(tokens, idIsWord ? 5 : 4, spec, true)
  )
}

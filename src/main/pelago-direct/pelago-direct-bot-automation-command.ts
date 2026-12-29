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
  '--item'
]
const SWITCHES = ['--json', '--once', '--enabled', '--disabled']

const SPECS: Readonly<Record<string, GovernedFlagSpec>> = {
  create: { valueFlags: new Set([...SCHEDULE_FLAGS, '--bot']), boolFlags: new Set(SWITCHES) },
  edit: { valueFlags: new Set([...SCHEDULE_FLAGS, '--id']), boolFlags: new Set(SWITCHES) },
  remove: { valueFlags: new Set(['--id']), boolFlags: new Set(['--json']) },
  run: { valueFlags: new Set(['--id']), boolFlags: new Set(['--json']) },
  'cancel-run': { valueFlags: new Set(['--id', '--run']), boolFlags: new Set(['--json']) }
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
function runsOftenerThanFourTimesAnHour(trigger: string): boolean {
  const fields = trigger.trim().split(/\s+/)
  if (fields.length !== 5) {
    return false
  }
  const minute = fields[0]!
  const step = /^\*\/(\d{1,2})$/.exec(minute)
  return step ? Number(step[1]) < 15 : !/^\d{1,2}(?:,\d{1,2}){0,3}$/.test(minute)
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
    !valuesOf(tokens, ['--trigger', '--schedule']).some(runsOftenerThanFourTimesAnHour)
  )
}

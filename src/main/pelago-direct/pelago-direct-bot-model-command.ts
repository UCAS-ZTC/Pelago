// Strict single-command allowlist validators for governed `bot model` and `bot configure` CLI calls.
import type { GovernedFlagSpec as FlagSpec, GovernedParsedToken as ParsedToken } from './pelago-direct-worker-command'

const MAX_BOT_SELECTOR_CHARS = 64

const BOT_MODEL_CATALOG_SPEC: FlagSpec = {
  valueFlags: new Set(['--bot']),
  boolFlags: new Set(['--all', '--json'])
}

// Explicitly exclude file-reading flags (`--prompt-file`) from auto-allow in `ask` mode.
const BOT_MODEL_RUN_SPEC: FlagSpec = {
  valueFlags: new Set([
    '--prompt',
    '--tier',
    '--specialty',
    '--agent',
    '--provider',
    '--model',
    '--effort',
    '--cwd',
    '--context',
    '--reason',
    '--bot'
  ]),
  boolFlags: new Set(['--async', '--no-tools', '--escalate', '--json'])
}

const BOT_MODEL_SWITCH_SPEC: FlagSpec = {
  valueFlags: new Set([
    '--reason',
    '--tier',
    '--specialty',
    '--agent',
    '--provider',
    '--model',
    '--effort',
    '--scope',
    '--bot'
  ]),
  boolFlags: new Set(['--no-tools', '--json'])
}

// Explicitly exclude file-reading flags (`--soul-file`) from auto-allow in `ask` mode.
const BOT_CONFIGURE_SPEC: FlagSpec = {
  valueFlags: new Set([
    '--bot',
    '--agent',
    '--model',
    '--soul',
    '--append-soul',
    '--description',
    '--inherit-soul',
    '--inherit-memory',
    '--inherit-skills',
    '--paused',
    '--reason'
  ]),
  boolFlags: new Set(['--dry-run', '--json'])
}

const BOT_MODEL_RUNS_SPEC: FlagSpec = {
  valueFlags: new Set(['--id', '--status', '--limit', '--bot']),
  boolFlags: new Set(['--json'])
}

const BOT_MODEL_STOP_SPEC: FlagSpec = {
  valueFlags: new Set(['--id', '--bot']),
  boolFlags: new Set(['--json'])
}

const BOT_MODEL_SUB_SPECS: Readonly<Record<string, FlagSpec>> = {
  catalog: BOT_MODEL_CATALOG_SPEC,
  run: BOT_MODEL_RUN_SPEC,
  runs: BOT_MODEL_RUNS_SPEC,
  stop: BOT_MODEL_STOP_SPEC,
  switch: BOT_MODEL_SWITCH_SPEC
}

type ValidateFlagsFn = (
  tokens: readonly ParsedToken[],
  startIdx: number,
  spec: FlagSpec,
  allowHelp?: boolean
) => boolean

/** Validates server-governed `bot model (catalog|run|switch)` and `bot configure` single commands. */
export function matchGovernedBotModelOrConfigureCommand(
  tokens: readonly ParsedToken[],
  validateFlags: ValidateFlagsFn
): boolean {
  const sub = tokens[2]
  if (!sub || sub.wasQuoted) {
    return false
  }
  if (sub.text === 'model') {
    const action = tokens[3]
    if (!action || action.wasQuoted) {
      return false
    }
    const spec = BOT_MODEL_SUB_SPECS[action.text]
    return spec ? validateFlags(tokens, 4, spec, true) : false
  }
  if (sub.text === 'configure') {
    const arg3 = tokens[3]
    if (arg3 && !arg3.text.startsWith('-')) {
      if (
        arg3.text.length === 0 ||
        arg3.text.length > MAX_BOT_SELECTOR_CHARS ||
        (!arg3.wasQuoted && arg3.text.startsWith('@'))
      ) {
        return false
      }
      return validateFlags(tokens, 4, BOT_CONFIGURE_SPEC, true)
    }
    return validateFlags(tokens, 3, BOT_CONFIGURE_SPEC, true)
  }
  return false
}

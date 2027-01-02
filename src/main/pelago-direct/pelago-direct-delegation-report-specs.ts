// Governed flag allowlist specs and matcher for `pelago bot report` and `pelago bot delegation ...`.
import type { GovernedFlagSpec, GovernedParsedToken } from './pelago-direct-worker-command'

export const REPORT_SPEC: GovernedFlagSpec = {
  valueFlags: new Set([
    '--delegation',
    '--id',
    '--task',
    '--summary',
    '--checks',
    '--result-json',
    '--artifacts',
    '--deliverables',
    '--deliverable',
    '--correction'
  ]),
  boolFlags: new Set(['--json'])
}

const DELEGATION_LIST_SPEC: GovernedFlagSpec = {
  valueFlags: new Set(['--bot', '--batch']),
  boolFlags: new Set(['--active', '--json'])
}

const DELEGATION_SHOW_SPEC: GovernedFlagSpec = {
  valueFlags: new Set(['--id', '--delegation']),
  boolFlags: new Set(['--json'])
}

export const DELEGATION_ACCEPT_SPEC: GovernedFlagSpec = {
  valueFlags: new Set(['--id', '--delegation', '--batch', '--feedback', '--note', '--report-version', '--open-parts']),
  boolFlags: new Set(['--json'])
}

const DELEGATION_MUTATE_SPEC: GovernedFlagSpec = {
  valueFlags: new Set(['--id', '--delegation', '--feedback']),
  boolFlags: new Set(['--json'])
}

export const DELEGATION_ASK_SPEC: GovernedFlagSpec = {
  valueFlags: new Set(['--id', '--delegation', '--question-id', '--question', '--option']),
  boolFlags: new Set(['--json'])
}

export const DELEGATION_ANSWER_SPEC: GovernedFlagSpec = {
  valueFlags: new Set(['--id', '--question-id', '--text']),
  boolFlags: new Set(['--json'])
}

export const DELEGATION_PROGRESS_SPEC: GovernedFlagSpec = {
  valueFlags: new Set(['--id', '--delegation', '--note', '--agreement']),
  boolFlags: new Set(['--json', '--tells-everyone'])
}

const DELEGATION_SUB_SPECS: Readonly<Record<string, GovernedFlagSpec>> = {
  list: DELEGATION_LIST_SPEC,
  show: DELEGATION_SHOW_SPEC,
  accept: DELEGATION_ACCEPT_SPEC,
  reject: DELEGATION_MUTATE_SPEC,
  cancel: DELEGATION_MUTATE_SPEC,
  ask: DELEGATION_ASK_SPEC,
  answer: DELEGATION_ANSWER_SPEC,
  progress: DELEGATION_PROGRESS_SPEC
}

export const DELEGATION_POSITIONAL_ID_ACTIONS: ReadonlySet<string> = new Set([
  'ask',
  'answer',
  'progress'
])

export function matchGovernedDelegationSubcommand(
  tokens: readonly GovernedParsedToken[],
  idPattern: RegExp,
  validateFlags: (
    tokens: readonly GovernedParsedToken[],
    startIdx: number,
    spec: GovernedFlagSpec,
    allowInlineValues?: boolean
  ) => boolean
): boolean {
  const action = tokens[3]
  if (!action || action.wasQuoted) {
    return false
  }
  const spec = DELEGATION_SUB_SPECS[action.text]
  if (!spec) {
    return false
  }
  const arg4 = tokens[4]
  if (DELEGATION_POSITIONAL_ID_ACTIONS.has(action.text) && arg4 && !arg4.text.startsWith('-')) {
    if (!idPattern.test(arg4.text)) {
      return false
    }
    return validateFlags(tokens, 5, spec, true)
  }
  return validateFlags(tokens, 4, spec, true)
}

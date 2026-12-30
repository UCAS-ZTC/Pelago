// Governed flag allowlist specs for `pelago bot report` and `pelago bot delegation accept`.
import type { GovernedFlagSpec } from './pelago-direct-worker-command'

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
    '--deliverable'
  ]),
  boolFlags: new Set(['--json'])
}

export const DELEGATION_ACCEPT_SPEC: GovernedFlagSpec = {
  valueFlags: new Set(['--id', '--delegation', '--batch', '--feedback', '--note']),
  boolFlags: new Set(['--json'])
}

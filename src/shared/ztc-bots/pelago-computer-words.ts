// Why Pelago is not signed in to a saved server. The sentences are fixed, so the app can show its own translation.
import type { PelagoCompanyToolProblem } from './pelago-company-tool'

export const PELAGO_COMPUTER_PROBLEMS = {
  unreachable:
    'The server could not be reached. Check the address and the port, and whether the server is running.',
  refused:
    'The server did not accept the account, the password or the key. Check them, then save them again.',
  key_unreadable:
    'The private key could not be read. It is not a complete private key, or its passphrase is missing or wrong.',
  one_time_code:
    'The server asks for a one-time code at every sign-in, which only a person can give. Employees cannot use it.',
  host_key_changed:
    'This is not the server Pelago knows under this address: it was reinstalled, or somebody stands in between. Nothing was sent to it. If you reinstalled it, open the server in Pelago and trust it again.',
  timed_out: 'The server did not answer in time.',
  changed: 'The server was changed or removed in Pelago meanwhile. Try again.',
  missing_secret: 'No password or key is saved for this server.',
  lost: 'The connection to the server broke off.',
  no_command: 'Pelago signed in, but the server runs no command for this account.'
} as const

export type PelagoComputerProblem = keyof typeof PELAGO_COMPUTER_PROBLEMS

/** What it means for the state of the tool; null when the server itself is not at fault. */
export const COMPANY_TOOL_PROBLEM_OF: Record<PelagoComputerProblem, PelagoCompanyToolProblem | null> = {
  unreachable: 'unreachable',
  refused: 'secret_refused',
  key_unreadable: 'secret_refused',
  one_time_code: 'other',
  host_key_changed: 'identity_changed',
  timed_out: 'timed_out',
  changed: null,
  missing_secret: 'secret_missing',
  lost: 'unreachable',
  no_command: 'other'
}

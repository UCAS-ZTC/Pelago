// How a connected tool is doing right now, as employees and the command line read it: always with the reason, so that
// nobody has to try its address to find out.
import type { PelagoCompanyToolProblem, PelagoCompanyToolState } from './pelago-company-tool'

export type PelagoToolReach = {
  state: Extract<PelagoCompanyToolState, 'works' | 'starting' | 'fails' | 'not_tried'>
  problem?: PelagoCompanyToolProblem
  /** What the last try said, without passwords and keys. */
  detail?: string
  /** When that was found out (epoch ms). */
  checkedAt?: number
  /** Nobody reached or used it for a week, so it is asked only once a day and when somebody wants it. */
  resting?: true
}

const PROBLEMS: Readonly<Record<PelagoCompanyToolProblem, string>> = {
  sign_in_needed: 'needs a sign-in by the owner',
  not_running: 'not running: the program is not open on this computer',
  secret_missing: 'its key is missing',
  secret_refused: 'its key was refused',
  unreachable: 'cannot be reached',
  timed_out: 'did not answer in time',
  does_not_start: 'does not start',
  identity_changed: 'another server answers than before',
  network_blocked:
    'blocked: its address is on this computer or in the private network, and the switch "Allow private / LAN network access" is off',
  program_missing: 'does not start: its program was not found on this computer',
  folder_missing: 'does not start: the folder it starts in is missing or may not be used',
  address_refused: 'has an address that Pelago does not call',
  other: 'does not work'
}

/** For employees, in English as everything Pelago tells them. `joinsTurn`: only Pelago Direct takes a tool in while a
 *  turn runs; the other engines get it when their next turn begins. */
export function toolReachEnglish(
  reach: PelagoToolReach | undefined,
  { joinsTurn = false }: { joinsTurn?: boolean } = {}
): string {
  switch (reach?.state) {
    case 'works':
      return 'works'
    case 'starting':
      return joinsTurn
        ? 'still starting, joins by itself'
        : 'still starting; it cannot join the turn that runs now, only a later one'
    case 'fails': {
      const why = PROBLEMS[reach.problem ?? 'other']
      const detail = reach.detail && reach.problem !== 'sign_in_needed' ? `: ${reach.detail}` : ''
      const at = reach.checkedAt === undefined ? '' : ` (checked ${new Date(reach.checkedAt).toISOString()})`
      return `${why}${detail}${at}${reach.resting ? ', unused for a week, so it is tried only when wanted' : ''}`
    }
    default:
      return 'not tried yet'
  }
}

/** In the list of an employee's tools; for one that starts, how the employee hears of it. */
export const toolReachInList = ({ name, reach }: { name: string; reach?: PelagoToolReach }): string | null =>
  reach
    ? `${toolReachEnglish(reach)}${reach.state === 'starting' ? `. Need it? \`pelago bot tools connect ${name}\` and Pelago tells you when it is there` : ''}`
    : null

/** For an employee whose chat is told as soon as the tool is there. */
export const TOOL_COMES_NEXT_TURN =
  'End this turn now with one sentence on what you wait for. Pelago writes to this chat as soon as the tool is there, and you go on then; the task stays open. Do not wait with a command, look for its files or start it yourself.'

/** What helps, for the employee who wanted it. */
export function toolReachNextStep(
  reach: PelagoToolReach,
  options: { isOwnerTold: boolean; joinsTurn?: boolean; isToldWhenReady?: boolean }
): string {
  if (reach.state === 'starting') {
    if (options.joinsTurn) {
      return 'Go on with something else; its tools appear by themselves when it is ready.'
    }
    return options.isToldWhenReady
      ? TOOL_COMES_NEXT_TURN
      : 'Go on without it and say in your result that it was not ready. Do not wait with a command, look for its files or start it yourself.'
  }
  switch (reach.problem) {
    case 'sign_in_needed':
      return `${
        options.isOwnerTold
          ? 'The owner has a sign-in button in this chat now and signs in themselves in the browser; you are told when it is done.'
          : 'Run `pelago bot tools connect <name>` to bring the owner a sign-in button.'
      } Say in one sentence what you need it for. Never sign in for them and do not call its address yourself.`
    case 'not_running':
      return 'Ask the owner to open the program; it then connects by itself.'
    case 'secret_missing':
    case 'secret_refused':
      return 'The owner enters its key in Settings, Connected tools.'
    case 'network_blocked':
      return 'Tell the owner: open Settings, Connected tools, this tool, turn on "Allow private / LAN network access" and save. Do not call its address yourself.'
    case 'program_missing':
      return 'Tell the owner to install the program, or to correct the command in Settings, Connected tools.'
    case 'folder_missing':
      return 'Tell the owner to correct the folder in Settings, Connected tools, this tool.'
    case 'address_refused':
      return 'Tell the owner to correct the address in Settings, Connected tools, this tool.'
    default:
      return 'Tell the owner this reason if they ask; do not call its address yourself.'
  }
}

// Tries a saved server right after it was added: signs in, recognizes it from then on, and says what it is.
import { getHostPelagoCredentialVaultStore, type PelagoCredentialVaultStore } from '../pelago-vault/pelago-credential-vault-store'
import type { PelagoCompanyToolProblem } from '../../../shared/ztc-bots/pelago-company-tool'
import {
  COMPANY_TOOL_PROBLEM_OF,
  PELAGO_COMPUTER_PROBLEMS,
  type PelagoComputerProblem
} from '../../../shared/ztc-bots/pelago-computer-words'
import { withComputer } from './pelago-computer-connections'
import { runOnComputer } from './pelago-computer-run'
import { PelagoComputerError } from './pelago-computer-sign-in'

const LOOK_TIMEOUT_MS = 20_000
/** POSIX and Linux or macOS; whatever a machine does not know stays empty. */
const LOOK = [
  'echo "kernel=$(uname -s 2>/dev/null)"',
  '[ -r /etc/os-release ] && ( . /etc/os-release; echo "name=$PRETTY_NAME" )',
  'echo "cores=$(nproc 2>/dev/null || getconf _NPROCESSORS_ONLN 2>/dev/null)"',
  `[ -r /proc/meminfo ] && awk '/^MemTotal:/ {print "memory=" $2}' /proc/meminfo`,
  `df -Pk "$HOME" 2>/dev/null | awk 'NR==2 {print "disk=" $4}'`,
  'true'
].join('\n')

const gigabytes = (kilobytes: string | undefined): string | null => {
  const value = Number(kilobytes) / 1024 / 1024
  return Number.isFinite(value) && value > 0 ? `${value < 10 ? value.toFixed(1) : Math.round(value)} GB` : null
}

/** `Ubuntu 24.04 LTS \u00b7 4 CPU \u00b7 7.8 GB RAM \u00b7 52 GB free`, read alike in every language. The server wrote it, so
 *  it is cut and cleaned. */
export function machineWords(printed: string): string {
  const said = new Map(
    printed.split(/\r?\n/).flatMap((line) => {
      const at = line.indexOf('=')
      return at > 0 ? [[line.slice(0, at), line.slice(at + 1).replace(/\p{Cc}/gu, '').trim().slice(0, 80)] as const] : []
    })
  )
  const cores = Number(said.get('cores'))
  const memory = gigabytes(said.get('memory'))
  const disk = gigabytes(said.get('disk'))
  return [
    said.get('name') || said.get('kernel') || 'System not recognized',
    ...(cores > 0 ? [`${cores} CPU`] : []),
    ...(memory ? [`${memory} RAM`] : []),
    ...(disk ? [`${disk} free`] : [])
  ].join(' \u00b7 ')
}

export type ComputerTried = { ok: boolean; words: string; problem?: PelagoCompanyToolProblem }

const failed = (problem: PelagoComputerProblem): ComputerTried => ({
  ok: false,
  words: PELAGO_COMPUTER_PROBLEMS[problem],
  problem: COMPANY_TOOL_PROBLEM_OF[problem] ?? 'other'
})

/** For the owner, so without a look at who may use it. The words hold no secret. */
export async function tryComputer(
  entryId: string,
  store: PelagoCredentialVaultStore = getHostPelagoCredentialVaultStore()
): Promise<ComputerTried> {
  const signal = AbortSignal.timeout(2 * LOOK_TIMEOUT_MS)
  try {
    const found = await store.readEntryForOwnerConnectivityTest(entryId)
    const computer = found?.entry.computer
    if (!found || !computer) {
      return failed('changed')
    }
    if (!found.secretValue) {
      return failed('missing_secret')
    }
    const run = await withComputer(
      { entryId, computer, secret: found.secretValue, passphrase: found.secondarySecret },
      signal,
      (client) => runOnComputer(client, { command: LOOK, timeoutMs: LOOK_TIMEOUT_MS, signal }),
      store
    )
    return { ok: true, words: machineWords(run.output.head) }
  } catch (error) {
    return error instanceof PelagoComputerError
      ? failed(error.problem)
      : signal.aborted
        ? failed('timed_out')
        : { ok: false, words: 'Pelago signed in, but the server runs no command for this account.', problem: 'other' }
  }
}

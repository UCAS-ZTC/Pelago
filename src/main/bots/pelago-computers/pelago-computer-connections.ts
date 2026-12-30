// One kept connection for each saved server, shared by all employees who use it at the same time.
import { createHash } from 'node:crypto'
import type { Client } from 'ssh2'
import {
  getHostPelagoCredentialVaultStore,
  subscribePelagoVaultChanges,
  type PelagoCredentialVaultStore
} from '../pelago-vault/pelago-credential-vault-store'
import {
  PelagoComputerError,
  signInToComputer,
  type ComputerSignIn
} from './pelago-computer-sign-in'

const QUIET_MS = 5 * 60_000

type Kept = {
  /** Another password, key or address is another connection. */
  signature: string
  client: Promise<Client>
  users: number
  quiet: NodeJS.Timeout | null
}

const kept = new Map<string, Kept>()
let isListening = false

function signatureOf({ computer, secret, passphrase }: ComputerSignIn): string {
  const { host, port, user, signIn } = computer
  return createHash('sha256')
    .update(JSON.stringify([host, port, user, signIn, secret, passphrase]))
    .digest('hex')
}

function drop(entryId: string, connection: Kept): void {
  if (connection.quiet) {
    clearTimeout(connection.quiet)
  }
  if (kept.get(entryId) === connection) {
    kept.delete(entryId)
  }
  void connection.client.then(
    (client) => client.destroy(),
    () => undefined
  )
}

export function closeComputer(entryId: string): void {
  const connection = kept.get(entryId)
  if (connection) {
    drop(entryId, connection)
  }
}

/** Also when Pelago quits. */
export function closeAllComputers(): void {
  for (const [entryId, connection] of kept) {
    drop(entryId, connection)
  }
}

async function signIn(input: ComputerSignIn, store: PelagoCredentialVaultStore): Promise<Client> {
  const { client, hostKey } = await signInToComputer(input)
  const { entryId, computer } = input
  const isKnown =
    computer.hostKey === hostKey ||
    (await store.rememberHostKey({ entryId, computer, hostKey }).catch(() => false))
  if (!isKnown) {
    client.destroy()
    throw new PelagoComputerError('changed')
  }
  return client
}

function connect(input: ComputerSignIn, store: PelagoCredentialVaultStore): Kept {
  const { entryId } = input
  const signature = signatureOf(input)
  const existing = kept.get(entryId)
  if (existing?.signature === signature) {
    return existing
  }
  if (existing) {
    drop(entryId, existing)
  }
  const connection: Kept = { signature, client: signIn(input, store), users: 0, quiet: null }
  kept.set(entryId, connection)
  void connection.client.then(
    (client) => client.on('close', () => drop(entryId, connection)),
    () => drop(entryId, connection)
  )
  return connection
}

const whenStopped = (signal: AbortSignal): Promise<never> =>
  new Promise((_resolve, reject) => {
    const stop = (): void => reject(new Error('Stopped.'))
    if (signal.aborted) {
      stop()
    }
    signal.addEventListener('abort', stop, { once: true })
  })

/** Runs `work` on the signed-in server. The connection stays open for the next call. */
export async function withComputer<T>(
  input: ComputerSignIn,
  signal: AbortSignal,
  work: (client: Client) => Promise<T>,
  store: PelagoCredentialVaultStore = getHostPelagoCredentialVaultStore()
): Promise<T> {
  if (!isListening) {
    isListening = true
    subscribePelagoVaultChanges((_reason, entryId) =>
      entryId ? closeComputer(entryId) : closeAllComputers()
    )
  }
  const connection = connect(input, store)
  if (connection.quiet) {
    clearTimeout(connection.quiet)
    connection.quiet = null
  }
  connection.users += 1
  try {
    // The sign-in is shared, so a stop only leaves it.
    const client = await Promise.race([connection.client, whenStopped(signal)])
    return await work(client)
  } finally {
    connection.users -= 1
    if (connection.users === 0 && kept.get(input.entryId) === connection) {
      connection.quiet = setTimeout(() => drop(input.entryId, connection), QUIET_MS)
      connection.quiet.unref()
    }
  }
}

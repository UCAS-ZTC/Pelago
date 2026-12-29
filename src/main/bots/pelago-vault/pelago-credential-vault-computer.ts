// A server in the vault: which machine its password belongs to, and the key by which the machine is recognized.
import type { PelagoComputer } from '../../../shared/ztc-bots/pelago-company-tool'
import type { PelagoVaultUpsertInput } from '../../../shared/ztc-bots/pelago-credential-vault-schema'

type StoredServer = { computer?: PelagoComputer | null; secretValue: string | null }

export type VaultHostKeyRequest = {
  entryId: string
  /** The server as it was when the sign-in began. */
  computer: Pick<PelagoComputer, 'host' | 'port' | 'user'>
  hostKey: string
}

const MIN_KEY_LINE = 24

/** A command that prints part of a private key must not get through because the rest is missing. */
export function privateKeyLines(secret: string): string[] {
  return /-----BEGIN [A-Z ]*PRIVATE KEY-----|^PuTTY-User-Key-File/.test(secret)
    ? secret
        .split(/[\r\n]+/)
        .map((line) => line.trim())
        .filter((line) => line.length >= MIN_KEY_LINE && !line.startsWith('-----'))
    : []
}

export function isSameServer(
  a: Pick<PelagoComputer, 'host' | 'port' | 'user'>,
  b: Pick<PelagoComputer, 'host' | 'port' | 'user'>
): boolean {
  return a.host.toLowerCase() === b.host.toLowerCase() && a.port === b.port && a.user === b.user
}

/** The server an entry holds after this edit. `isOther`: whatever was kept for the old one does not go along. */
export function nextVaultComputer(
  input: Pick<PelagoVaultUpsertInput, 'computer' | 'secretValue'>,
  existing: StoredServer | null,
  isWebService: boolean
): { computer: PelagoComputer | null; isOther: boolean } {
  const before = existing?.computer ?? null
  const wanted = input.computer === undefined ? before : input.computer
  if (wanted && isWebService) {
    throw new Error('One entry holds either a server or a web service. Save them as two.')
  }
  const isSame =
    before && wanted
      ? isSameServer(before, wanted) && before.signIn === wanted.signIn
      : before === wanted
  if (!isSame && existing?.secretValue && input.secretValue === undefined) {
    throw new Error(
      'The address, the account or the way to sign in changed. Give the password or key again: a saved one is never sent to another machine.'
    )
  }
  if (!wanted) {
    return { computer: null, isOther: !isSame }
  }
  const isSameMachine = before !== null && isSameServer(before, wanted)
  return {
    computer: { ...wanted, hostKey: isSameMachine && wanted.hostKey !== null ? before.hostKey : null },
    isOther: !isSame
  }
}

/** `updatedAt` stays: an approval given meanwhile must not look stale because the server was recognized. */
export function rememberHostKey(
  entry: StoredServer | undefined,
  request: VaultHostKeyRequest
): 'stored' | 'known' | 'other' {
  const computer = entry?.computer
  if (!computer || !isSameServer(computer, request.computer)) {
    return 'other'
  }
  if (computer.hostKey !== null) {
    return computer.hostKey === request.hostKey ? 'known' : 'other'
  }
  computer.hostKey = request.hostKey
  return 'stored'
}

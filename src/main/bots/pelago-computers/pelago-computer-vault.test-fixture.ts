// A vault of its own in a temporary folder, with one server in it.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { _resetSecretStoreForTests, setSecretStore } from '../../../shared/secure-storage/secret-store'
import {
  PelagoVaultUpsertParams,
  type PelagoVaultUpsertInput
} from '../../../shared/ztc-bots/pelago-credential-vault-schema'
import {
  createPelagoCredentialVaultStore,
  type PelagoCredentialVaultStore
} from '../pelago-vault/pelago-credential-vault-store'

export type TestVault = {
  dir: string
  file: string
  store: PelagoCredentialVaultStore
  save: (over?: Partial<PelagoVaultUpsertInput>) => ReturnType<PelagoCredentialVaultStore['upsertEntry']>
  remove: () => void
}

export const testPassword = (): string => ['horse', 'battery', Math.random().toString(36).slice(2, 10)].join('+')

export const serverAt = (port: number, over = {}) => ({
  host: '127.0.0.1',
  port,
  user: 'agent',
  signIn: 'password' as const,
  use: 'free' as const,
  hostKey: null,
  ...over
})

export function openTestVault(): TestVault {
  setSecretStore({
    isEncryptionAvailable: () => true,
    mockKeychain: () => false,
    describeProtectionGap: () => null,
    describeSealing: () => ({ kind: 'os-keychain' }),
    encryptString: (text) => Buffer.from(`S:${text}`, 'utf8'),
    decryptString: (cipher) => cipher.toString('utf8').slice(2)
  })
  const dir = mkdtempSync(join(tmpdir(), 'pelago-computers-'))
  const file = join(dir, 'vault.enc')
  const store = createPelagoCredentialVaultStore(file)
  return {
    dir,
    file,
    store,
    save: (over = {}) =>
      store.upsertEntry(
        PelagoVaultUpsertParams.parse({
          label: 'Build box',
          category: 'dev_service',
          serviceName: 'Build box',
          visibility: 'all_bots',
          ...over
        })
      ),
    remove: () => {
      _resetSecretStoreForTests()
      rmSync(dir, { recursive: true, force: true })
    }
  }
}

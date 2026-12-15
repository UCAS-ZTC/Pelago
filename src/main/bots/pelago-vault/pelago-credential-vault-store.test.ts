import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { setSecretStore, type SecretSealing } from '../../../shared/secure-storage/secret-store'
import { PelagoVaultUpsertParams } from '../../../shared/ztc-bots/pelago-credential-vault-schema'
import {
  createPelagoCredentialVaultStore,
  PelagoCredentialVaultError
} from './pelago-credential-vault-store'

let dir = ''
let encEnabled = true
let mockKeychainMode = false
let sealingMode: SecretSealing | undefined = { kind: 'os-keychain' }
let protectionGap: string | null = null

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'pelago-cred-vault-'))
  encEnabled = true
  mockKeychainMode = false
  sealingMode = { kind: 'os-keychain' }
  protectionGap = null
  setSecretStore({
    isEncryptionAvailable: () => encEnabled,
    encryptString: (text) => Buffer.from(`SEALED:${Buffer.from(text, 'utf8').toString('base64')}`),
    decryptString: (buf) => {
      const s = buf.toString('utf8')
      if (!s.startsWith('SEALED:')) {
        throw new Error('corrupt')
      }
      return Buffer.from(s.slice(7), 'base64').toString('utf8')
    },
    describeProtectionGap: () => (encEnabled ? protectionGap : 'OS encryption unavailable'),
    describeSealing: () =>
      encEnabled
        ? (sealingMode ?? { kind: 'none', reason: 'unsealed' })
        : { kind: 'none', reason: 'unavailable' },
    mockKeychain: () => mockKeychainMode
  })
})

afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

describe('PelagoCredentialVaultStore', () => {
  it('stores credentials encrypted at rest, never leaks secrets in summaries or bot metadata, and enforces ACL', async () => {
    const file = join(dir, 'vault.enc')
    const store = createPelagoCredentialVaultStore(file)
    const secretPass = ` ${['pelago', 'test', 'pw', '998877'].join('-')} `
    const backupCode1 = ['REC', 'CODE', '884422'].join('-')

    const created = await store.upsertEntry({
      label: 'Work Gmail',
      category: 'email',
      serviceName: 'Gmail',
      loginIdentifier: 'ops@example.com',
      url: 'https://mail.google.com/mail/u/0?token=leakme#inbox',
      visibility: 'departments',
      authorizedDepartmentIds: ['ops-dept'],
      secretValue: secretPass,
      recoveryNotes: `Phone authenticator\n${backupCode1}`
    })

    expect(created.hasSecret).toBe(true)
    expect('secretValue' in created).toBe(false)

    // Disk file must be sealed and contain zero plaintext password or email
    const rawDisk = readFileSync(file, 'utf8')
    expect(rawDisk.startsWith('PELAGO-CRED-VAULT-ENC-V1\n')).toBe(true)
    expect(rawDisk).not.toContain(secretPass.trim())
    expect(rawDisk).not.toContain('ops@example.com')

    // Authorized bot sees sanitized metadata only (query/hash stripped) — zero secrets
    const authorizedMeta = await store.listAuthorizedMetadataForBot('bot-1', 'ops-dept')
    expect(authorizedMeta).toEqual([
      {
        id: created.id,
        label: 'Work Gmail',
        category: 'email',
        serviceName: 'Gmail',
        loginIdentifier: 'ops@example.com',
        url: 'https://mail.google.com/mail/u/0'
      }
    ])
    // Unauthorized bot sees nothing
    expect(await store.listAuthorizedMetadataForBot('bot-2', 'other-dept')).toEqual([])

    // Global secret collector includes secretValue AND recoveryNotes lines (H2)
    const allSecrets = await store.listAllSecretValues()
    expect(allSecrets).toContain(secretPass.trim())
    expect(allSecrets).toContain(backupCode1)

    // Owner edit without sending secretValue preserves prior encrypted secret WITH whitespace (M1)
    const updated = await store.upsertEntry({
      id: created.id,
      label: 'Work Gmail (Primary)',
      category: 'email',
      serviceName: 'Gmail',
      loginIdentifier: 'ops@example.com',
      visibility: 'owner_only'
    })
    expect(updated.hasSecret).toBe(true)
    expect(await store.listAuthorizedMetadataForBot('bot-1', 'ops-dept')).toEqual([])
    const revealed = await store.revealSecret(created.id)
    expect(revealed.secretValue).toBe(secretPass)

    // Explicit null clears existing secret (M1)
    const cleared = await store.upsertEntry({
      id: created.id,
      label: 'Work Gmail (Primary)',
      category: 'email',
      serviceName: 'Gmail',
      loginIdentifier: 'ops@example.com',
      secretValue: null
    })
    expect(cleared.hasSecret).toBe(false)
    expect((await store.revealSecret(created.id)).secretValue).toBeNull()

    // Audit trail records operations without any secret plaintext
    const audits = await store.listAudit(10)
    expect(audits.map((a) => a.action)).toContain('revealed')
    expect(audits.map((a) => a.action)).toContain('acl_changed')
    expect(JSON.stringify(audits)).not.toContain(secretPass.trim())
    expect(JSON.stringify(audits)).not.toContain(backupCode1)
  })

  it('fails closed on unavailable, basic_text, host-key, or mock-keychain backends and rejects payment/credentialed URLs', async () => {
    const store = createPelagoCredentialVaultStore(join(dir, 'vault.enc'))
    // Reject credentialed URL at schema boundary (M4)
    expect(() =>
      PelagoVaultUpsertParams.parse({
        label: 'Bad URL',
        category: 'other',
        serviceName: 'Svc',
        loginIdentifier: 'u',
        url: 'https://user:secret@example.com/login'
      })
    ).toThrow()

    await expect(
      store.upsertEntry({
        label: 'My Credit Card',
        category: 'other',
        serviceName: 'Bank',
        loginIdentifier: 'me',
        secretValue: ['4111', '1111', '1111', '1111'].join('')
      })
    ).rejects.toThrow(PelagoCredentialVaultError)

    // Linux basic_text / weak sealing (H1 / C2)
    sealingMode = { kind: 'none', reason: 'basic_text backend uses hardcoded key' }
    expect((await store.listEntries()).available).toBe(false)
    await expect(
      store.upsertEntry({
        label: 'Gmail',
        category: 'email',
        serviceName: 'Google',
        loginIdentifier: 'a@b.com',
        secretValue: 'my-secret-pass'
      })
    ).rejects.toThrow(PelagoCredentialVaultError)

    // Mock keychain rejected (H1)
    sealingMode = { kind: 'os-keychain' }
    mockKeychainMode = true
    expect((await store.listEntries()).available).toBe(false)

    // Encryption unavailable
    mockKeychainMode = false
    encEnabled = false
    const listed = await store.listEntries()
    expect(listed.available).toBe(false)
    expect(listed.entries).toEqual([])
  })

  it('purges .bak on delete/rotation, rejects edit of deleted id, and prunes stale dept/bot ACLs', async () => {
    const file = join(dir, 'vault.enc')
    const bak = `${file}.bak`
    const store = createPelagoCredentialVaultStore(file)
    const entry = await store.upsertEntry({
      label: 'X Main',
      category: 'social_media',
      serviceName: 'X',
      loginIdentifier: '@pelago',
      visibility: 'departments',
      authorizedDepartmentIds: ['dept-ops'],
      secretValue: 'old-secret-token-1'
    })

    // Prune deleted department ACL -> falls back to owner_only (L2)
    expect(await store.pruneDeletedDepartmentAcl('dept-ops')).toBe(1)
    const afterPrune = (await store.listEntries()).entries[0]
    expect(afterPrune?.visibility).toBe('owner_only')
    expect(afterPrune?.authorizedDepartmentIds).toEqual([])

    // Rotate secret -> .bak must be purged so old secret never resurrects (H3)
    await store.upsertEntry({
      id: entry.id,
      label: 'X Main',
      category: 'social_media',
      serviceName: 'X',
      loginIdentifier: '@pelago',
      secretValue: 'new-secret-token-2'
    })
    expect(existsSync(bak)).toBe(false)

    // Delete entry -> .bak purged; corrupting primary cannot resurrect deleted entry (H3)
    expect(await store.deleteEntry(entry.id)).toBe(true)
    expect(existsSync(bak)).toBe(false)

    // Editing a deleted entry id throws not_found instead of recreating with null secrets (M2)
    await expect(
      store.upsertEntry({
        id: entry.id,
        label: 'Ghost',
        category: 'social_media',
        serviceName: 'X',
        loginIdentifier: '@pelago'
      })
    ).rejects.toThrow(/not found/i)

    // Non-secret write leaves .bak which recovers if primary is lost (Bug M2)
    const e2 = await store.upsertEntry({
      label: 'GitHub',
      category: 'dev_service',
      serviceName: 'GitHub',
      loginIdentifier: 'dev@example.com',
      secretValue: 'gh-demo-secret-value'
    })
    await store.upsertEntry({
      id: e2.id,
      label: 'GitHub Primary',
      category: 'dev_service',
      serviceName: 'GitHub',
      loginIdentifier: 'dev@example.com'
    })
    expect(existsSync(bak)).toBe(true)
    rmSync(file, { force: true })
    const recovered = await store.listEntries()
    expect(recovered.entries.length).toBe(1)
    expect(recovered.entries[0]?.id).toBe(e2.id)

    // Corrupt vault throws clean static PelagoCredentialVaultError('corrupt') (M1)
    rmSync(bak, { force: true })
    writeFileSync(file, 'PELAGO-CRED-VAULT-ENC-V1\nnot-valid-cipher\n', 'utf8')
    await expect(store.listEntries()).rejects.toThrow(
      'Could not decrypt or parse credential vault.'
    )
  })

  it('inherits parent and ancestor department vault ACLs for sub-department bots', async () => {
    const file = join(dir, 'vault-subdept.enc')
    const store = createPelagoCredentialVaultStore(file)
    const parentEntry = await store.upsertEntry({
      label: 'Engineering Staging Account',
      category: 'dev_service',
      serviceName: 'Staging',
      loginIdentifier: 'eng-staging@example.com',
      visibility: 'departments',
      authorizedDepartmentIds: ['dept-eng'],
      secretValue: ['stg', 'pw', '112233'].join('-')
    })
    const siblingEntry = await store.upsertEntry({
      label: 'Sales CRM',
      category: 'other',
      serviceName: 'CRM',
      loginIdentifier: 'sales@example.com',
      visibility: 'departments',
      authorizedDepartmentIds: ['dept-sales'],
      secretValue: ['crm', 'pw', '445566'].join('-')
    })

    // Sub-department bot passes lineage [selfDept, parentDept, rootDept] -> inherits dept-eng vault ACL!
    const inherited = await store.listAuthorizedMetadataForBot('bot-fe', [
      'dept-fe-squad',
      'dept-eng',
      'dept-root'
    ])
    expect(inherited.map((item) => item.id)).toEqual([parentEntry.id])
    expect(inherited.map((item) => item.id)).not.toContain(siblingEntry.id)
  })
})

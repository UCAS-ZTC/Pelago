// Strictly local-desktop owner-only RPC methods for Pelago Shared Brain Local Encrypted Credential Vault.
import {
  PelagoVaultAuditParams,
  PelagoVaultCopyParams,
  PelagoVaultDeleteParams,
  PelagoVaultListParams,
  PelagoVaultRevealParams,
  PelagoVaultTestConnectivityParams,
  PelagoVaultUpsertParams
} from '../../../../shared/ztc-bots/pelago-credential-vault-schema'
import {
  getHostPelagoCredentialVaultStore,
  PelagoCredentialVaultError
} from '../../../bots/pelago-vault/pelago-credential-vault-store'
import { noteEntryRegisteredByOwner } from '../../../bots/pelago-company-tools/pelago-company-tool-registered'
import { noteServiceAnswer } from '../../../bots/pelago-company-tools/pelago-company-tool-use'
import { runVaultConnectivityTest } from '../../../pelago-direct/pelago-direct-vault-connectivity'
import { defineMethod, InvalidArgumentError } from '../core'
import { localDesktopOwnerOnly } from './bots-caller-gates'

function mapVaultError(err: unknown): never {
  if (err instanceof InvalidArgumentError) {
    throw err
  }
  if (err instanceof PelagoCredentialVaultError) {
    throw new InvalidArgumentError(err.message)
  }
  throw new InvalidArgumentError('Pelago Credential Vault operation failed.')
}

export const PELAGO_CREDENTIAL_VAULT_METHODS = [
  defineMethod({
    name: 'bots.vault.list',
    permission: 'workspace',
    params: PelagoVaultListParams,
    handler: async (_params, context) => {
      localDesktopOwnerOnly(
        context,
        'Only the local desktop owner can access the Pelago Credential Vault.'
      )
      try {
        return await getHostPelagoCredentialVaultStore().listEntries()
      } catch (err) {
        mapVaultError(err)
      }
    }
  }),

  defineMethod({
    name: 'bots.vault.upsert',
    permission: 'workspace',
    params: PelagoVaultUpsertParams,
    handler: async (params, context) => {
      localDesktopOwnerOnly(
        context,
        'Only the local desktop owner can save credentials in the Pelago Credential Vault.'
      )
      try {
        const entry = await getHostPelagoCredentialVaultStore().upsertEntry(params)
        if (!params.id) {
          noteEntryRegisteredByOwner(entry)
        }
        context.runtime.notifyBotsChanged?.({ kinds: ['settings'] })
        return { entry }
      } catch (err) {
        mapVaultError(err)
      }
    }
  }),

  defineMethod({
    name: 'bots.vault.delete',
    permission: 'workspace',
    params: PelagoVaultDeleteParams,
    handler: async (params, context) => {
      localDesktopOwnerOnly(
        context,
        'Only the local desktop owner can delete credentials from the Pelago Credential Vault.'
      )
      try {
        const deleted = await getHostPelagoCredentialVaultStore().deleteEntry(params.id)
        if (deleted) {
          context.runtime.notifyBotsChanged?.({ kinds: ['settings'] })
        }
        return { deleted }
      } catch (err) {
        mapVaultError(err)
      }
    }
  }),

  defineMethod({
    name: 'bots.vault.revealSecret',
    permission: 'workspace',
    params: PelagoVaultRevealParams,
    handler: async (params, context) => {
      localDesktopOwnerOnly(
        context,
        'Only the local desktop owner can reveal secrets in the Pelago Credential Vault.'
      )
      try {
        return await getHostPelagoCredentialVaultStore().revealSecret(params.id)
      } catch (err) {
        mapVaultError(err)
      }
    }
  }),

  defineMethod({
    name: 'bots.vault.copySecret',
    permission: 'workspace',
    params: PelagoVaultCopyParams,
    handler: async (params, context) => {
      localDesktopOwnerOnly(
        context,
        'Only the local desktop owner can copy secrets from the Pelago Credential Vault.'
      )
      try {
        const found = await getHostPelagoCredentialVaultStore().readSecretField(
          params.id,
          params.field
        )
        if (!found) {
          return { copied: false, value: null as string | null, clearAfterSeconds: 0 }
        }
        return { copied: true, value: found.value, clearAfterSeconds: 30 }
      } catch (err) {
        mapVaultError(err)
      }
    }
  }),

  defineMethod({
    name: 'bots.vault.audit',
    permission: 'workspace',
    params: PelagoVaultAuditParams,
    handler: async (params, context) => {
      localDesktopOwnerOnly(
        context,
        'Only the local desktop owner can view Pelago Credential Vault audit logs.'
      )
      try {
        const audits = await getHostPelagoCredentialVaultStore().listAudit(params.limit)
        return { audits }
      } catch (err) {
        mapVaultError(err)
      }
    }
  }),

  defineMethod({
    name: 'bots.vault.testConnectivity',
    permission: 'workspace',
    params: PelagoVaultTestConnectivityParams,
    handler: async (params, context) => {
      localDesktopOwnerOnly(
        context,
        'Only the local desktop owner can test Pelago Credential Vault connectivity.'
      )
      try {
        const result = await runVaultConnectivityTest(params)
        // With the key as it is saved, the answer also says how the saved service is doing.
        if (params.entryId && params.secretValue === undefined && params.secondarySecret === undefined && result.status !== null) {
          noteServiceAnswer(params.entryId, result.status)
        }
        return result
      } catch (err) {
        mapVaultError(err)
      }
    }
  })
] as const

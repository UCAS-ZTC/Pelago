// IPC handlers for saving, clearing, and checking encrypted local Azure DevOps & Gitea tokens.
import { ipcMain } from 'electron'
import type { IpcHandleRegistrar } from '../lazy-ipc-handle-group'
import { createTrustedIpcRegistrar } from '../renderer-requests/main-renderer-sender-trust'
import {
  clearAzureDevOpsCredential,
  ensureAzureDevOpsCredentialLoaded,
  saveAzureDevOpsCredential
} from '../../azure-devops/credential-store'
import {
  clearGiteaCredential,
  ensureGiteaCredentialLoaded,
  saveGiteaCredential
} from '../../gitea/credential-store'
import { _resetPreflightCache } from '../../preflight/agent-detection'

const MAX_CREDENTIAL_FIELD_LENGTH = 4096

export type AzureDevOpsCredentialSaveArgs = {
  pat?: string | null
  accessToken?: string | null
  apiBaseUrl?: string | null
  username?: string | null
}

export type AzureDevOpsCredentialStatusResult = {
  configured: boolean
  hasStoredCredential: boolean
  hasPat: boolean
  hasAccessToken: boolean
  apiBaseUrl: string | null
  username: string | null
  source: 'environment' | 'stored' | 'none'
}

export type GiteaCredentialSaveArgs = {
  token?: string | null
  apiBaseUrl?: string | null
}

export type GiteaCredentialStatusResult = {
  configured: boolean
  hasStoredCredential: boolean
  hasToken: boolean
  apiBaseUrl: string | null
  source: 'environment' | 'stored' | 'none'
}

export type TokenForgeSaveResult<TStatus> =
  | { ok: true; status: TStatus }
  | { ok: false; error: string }

function readOptionalTrimmed(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null
  }
  const trimmed = value.trim()
  if (!trimmed) {
    return null
  }
  if (trimmed.length > MAX_CREDENTIAL_FIELD_LENGTH) {
    throw new Error('Credential field exceeds maximum allowed length.')
  }
  return trimmed
}

function normalizeOptionalHttpUrl(raw: string | null): { valid: boolean; value: string | null } {
  if (!raw) {
    return { valid: true, value: null }
  }
  try {
    const parsed = new URL(raw)
    if (
      (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') ||
      parsed.username ||
      parsed.password
    ) {
      return { valid: false, value: null }
    }
    const pathname = parsed.pathname.replace(/\/+$/, '')
    return { valid: true, value: `${parsed.origin}${pathname}` }
  } catch {
    return { valid: false, value: null }
  }
}

function hasEnvValue(...names: string[]): boolean {
  return names.some((name) => Boolean(process.env[name]?.trim()))
}

export async function getAzureDevOpsCredentialStatus(): Promise<AzureDevOpsCredentialStatusResult> {
  const stored = await ensureAzureDevOpsCredentialLoaded()
  const envConfigured = hasEnvValue(
    'PELAGO_AZURE_DEVOPS_TOKEN',
    'ORCA_AZURE_DEVOPS_TOKEN',
    'PELAGO_AZURE_DEVOPS_PAT',
    'ORCA_AZURE_DEVOPS_PAT',
    'PELAGO_AZURE_DEVOPS_ACCESS_TOKEN',
    'ORCA_AZURE_DEVOPS_ACCESS_TOKEN'
  )
  const hasPat = Boolean(stored?.pat)
  const hasAccessToken = Boolean(stored?.accessToken)
  const hasStoredCredential = hasPat || hasAccessToken
  return {
    configured: envConfigured || hasStoredCredential,
    hasStoredCredential,
    hasPat,
    hasAccessToken,
    apiBaseUrl: stored?.apiBaseUrl ?? null,
    username: stored?.username ?? null,
    source: envConfigured ? 'environment' : hasStoredCredential ? 'stored' : 'none'
  }
}

export async function getGiteaCredentialStatus(): Promise<GiteaCredentialStatusResult> {
  const stored = await ensureGiteaCredentialLoaded()
  const envConfigured = hasEnvValue('PELAGO_GITEA_TOKEN', 'ORCA_GITEA_TOKEN')
  const hasToken = Boolean(stored?.token)
  return {
    configured: envConfigured || hasToken,
    hasStoredCredential: hasToken,
    hasToken,
    apiBaseUrl: stored?.apiBaseUrl ?? null,
    source: envConfigured ? 'environment' : hasToken ? 'stored' : 'none'
  }
}

function asPlainRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

export function registerTokenForgeCredentialHandlers(ipc: IpcHandleRegistrar = ipcMain): void {
  const trustedIpc = createTrustedIpcRegistrar(ipc)

  trustedIpc.handle(
    'azureDevOps:saveCredential',
    'main-only',
    async (
      _event,
      rawArgs: unknown
    ): Promise<TokenForgeSaveResult<AzureDevOpsCredentialStatusResult>> => {
      const rec = asPlainRecord(rawArgs)
      if (!rec) {
        return { ok: false, error: 'Invalid Azure DevOps credential payload.' }
      }
      try {
        const pat = readOptionalTrimmed(rec.pat)
        const accessToken = readOptionalTrimmed(rec.accessToken)
        const username = readOptionalTrimmed(rec.username)
        const urlCheck = normalizeOptionalHttpUrl(readOptionalTrimmed(rec.apiBaseUrl))
        if (!urlCheck.valid) {
          return { ok: false, error: 'Enter a valid http:// or https:// Azure DevOps URL.' }
        }
        if (!pat && !accessToken) {
          return { ok: false, error: 'Enter an Azure DevOps personal access token.' }
        }
        await saveAzureDevOpsCredential({
          pat,
          accessToken,
          apiBaseUrl: urlCheck.value,
          username
        })
        _resetPreflightCache()
        return { ok: true, status: await getAzureDevOpsCredentialStatus() }
      } catch (error) {
        return {
          ok: false,
          error: error instanceof Error ? error.message : 'Failed to save Azure DevOps token.'
        }
      }
    }
  )

  trustedIpc.handle('azureDevOps:clearCredential', 'main-only', async (): Promise<void> => {
    await clearAzureDevOpsCredential()
    _resetPreflightCache()
  })

  trustedIpc.handle(
    'azureDevOps:credentialStatus',
    'main-only',
    async (): Promise<AzureDevOpsCredentialStatusResult> => {
      return getAzureDevOpsCredentialStatus()
    }
  )

  trustedIpc.handle(
    'gitea:saveCredential',
    'main-only',
    async (
      _event,
      rawArgs: unknown
    ): Promise<TokenForgeSaveResult<GiteaCredentialStatusResult>> => {
      const rec = asPlainRecord(rawArgs)
      if (!rec) {
        return { ok: false, error: 'Invalid Gitea credential payload.' }
      }
      try {
        const token = readOptionalTrimmed(rec.token)
        const urlCheck = normalizeOptionalHttpUrl(readOptionalTrimmed(rec.apiBaseUrl))
        if (!urlCheck.valid) {
          return { ok: false, error: 'Enter a valid http:// or https:// Gitea server URL.' }
        }
        if (!token) {
          return { ok: false, error: 'Enter a Gitea personal access token.' }
        }
        await saveGiteaCredential({ token, apiBaseUrl: urlCheck.value })
        _resetPreflightCache()
        return { ok: true, status: await getGiteaCredentialStatus() }
      } catch (error) {
        return {
          ok: false,
          error: error instanceof Error ? error.message : 'Failed to save Gitea token.'
        }
      }
    }
  )

  trustedIpc.handle('gitea:clearCredential', 'main-only', async (): Promise<void> => {
    await clearGiteaCredential()
    _resetPreflightCache()
  })

  trustedIpc.handle(
    'gitea:credentialStatus',
    'main-only',
    async (): Promise<GiteaCredentialStatusResult> => {
      return getGiteaCredentialStatus()
    }
  )
}

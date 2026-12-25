import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const resetPreflightCache = vi.hoisted(() => vi.fn())
const trustedSenderRef = vi.hoisted(() => ({ current: null as { id: number } | null }))

vi.mock('electron', () => ({
  ipcMain: { handle: vi.fn() }
}))

vi.mock('../ui', () => ({
  getTrustedUIRendererWebContents: () => trustedSenderRef.current,
  isTrustedUIRenderer: (sender: { id: number }) =>
    trustedSenderRef.current !== null && trustedSenderRef.current.id === sender.id
}))

vi.mock('../../window/desktop-bundle-paths', () => ({
  desktopRendererHtmlPath: (page: string) =>
    process.platform === 'win32' ? `C:\\app\\out\\renderer\\${page}` : `/app/out/renderer/${page}`
}))

vi.mock('../../window/workspace-space-window', () => ({
  isWorkspaceSpaceWindowRenderer: () => false
}))

vi.mock('../../window/dashboard-popout-window', () => ({
  isDashboardPopoutRenderer: () => false
}))

vi.mock('../../preflight/agent-detection', () => ({
  _resetPreflightCache: resetPreflightCache
}))

import { _setAzureDevOpsCredentialPathForTest } from '../../azure-devops/credential-store'
import { _setGiteaCredentialPathForTest } from '../../gitea/credential-store'
import { registerTokenForgeCredentialHandlers } from './token-forge-credentials'

const ENV_KEYS = [
  'PELAGO_AZURE_DEVOPS_TOKEN',
  'ORCA_AZURE_DEVOPS_TOKEN',
  'PELAGO_AZURE_DEVOPS_PAT',
  'ORCA_AZURE_DEVOPS_PAT',
  'PELAGO_AZURE_DEVOPS_ACCESS_TOKEN',
  'ORCA_AZURE_DEVOPS_ACCESS_TOKEN',
  'PELAGO_GITEA_TOKEN',
  'ORCA_GITEA_TOKEN'
] as const

const savedEnv = new Map<string, string | undefined>()
let tempDir: string | null = null

function makeMainFrameEvent(id: number, subframe = false) {
  const url = pathToFileURL(
    process.platform === 'win32' ? 'C:\\app\\out\\renderer\\index.html' : '/app/out/renderer/index.html'
  ).href
  const mainFrame = { url }
  return {
    sender: {
      id,
      isDestroyed: () => false,
      getType: () => 'window',
      getURL: () => url,
      mainFrame
    },
    senderFrame: subframe ? { url } : mainFrame
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubEnv('ELECTRON_RENDERER_URL', '')
  trustedSenderRef.current = { id: 1 }
  for (const key of ENV_KEYS) {
    savedEnv.set(key, process.env[key])
    delete process.env[key]
  }
  tempDir = mkdtempSync(join(tmpdir(), 'pelago-forge-ipc-'))
  _setAzureDevOpsCredentialPathForTest(join(tempDir, 'ado.enc'))
  _setGiteaCredentialPathForTest(join(tempDir, 'gitea.enc'))
})

afterEach(() => {
  _setAzureDevOpsCredentialPathForTest(null)
  _setGiteaCredentialPathForTest(null)
  for (const [key, value] of savedEnv.entries()) {
    if (value === undefined) {
      delete process.env[key]
    } else {
      process.env[key] = value
    }
  }
  savedEnv.clear()
  if (tempDir) {
    rmSync(tempDir, { recursive: true, force: true })
    tempDir = null
  }
})

describe('token-forge-credentials IPC handlers (Azure DevOps & Gitea)', () => {
  it('saves, reports non-secret status, and clears encrypted Azure DevOps and Gitea credentials', async () => {
    const trustedEvent = makeMainFrameEvent(1)
    const handlers = new Map<string, (event: unknown, ...args: unknown[]) => Promise<unknown>>()
    registerTokenForgeCredentialHandlers({
      handle: (channel, handler) => {
        handlers.set(
          channel,
          handler as (event: unknown, ...args: unknown[]) => Promise<unknown>
        )
      }
    })

    const initialAdo = await handlers.get('azureDevOps:credentialStatus')!(trustedEvent)
    expect(initialAdo).toMatchObject({
      configured: false,
      hasStoredCredential: false,
      source: 'none'
    })

    // Rejects invalid URL with embedded credentials or missing token.
    expect(
      await handlers.get('azureDevOps:saveCredential')!(trustedEvent, { pat: '   ' })
    ).toMatchObject({ ok: false })
    expect(
      await handlers.get('azureDevOps:saveCredential')!(
        trustedEvent,
        { pat: 'unit-test-pat', apiBaseUrl: 'https://user:pass@dev.azure.com/org' }
      )
    ).toMatchObject({ ok: false })

    const savedAdo = (await handlers.get('azureDevOps:saveCredential')!(
      trustedEvent,
      { pat: 'unit-test-pat', apiBaseUrl: 'https://dev.azure.com/acme/' }
    )) as { ok: true; status: Record<string, unknown> }
    expect(savedAdo.ok).toBe(true)
    expect(savedAdo.status).toEqual({
      configured: true,
      hasStoredCredential: true,
      hasPat: true,
      hasAccessToken: false,
      apiBaseUrl: 'https://dev.azure.com/acme',
      username: null,
      source: 'stored'
    })
    // Secret value is never echoed back over IPC.
    expect(JSON.stringify(savedAdo)).not.toContain('unit-test-pat')
    expect(resetPreflightCache).toHaveBeenCalledTimes(1)

    await handlers.get('azureDevOps:clearCredential')!(trustedEvent)
    expect(resetPreflightCache).toHaveBeenCalledTimes(2)
    expect(await handlers.get('azureDevOps:credentialStatus')!(trustedEvent)).toMatchObject({
      configured: false,
      hasStoredCredential: false,
      source: 'none'
    })

    // Gitea flow
    expect(
      await handlers.get('gitea:saveCredential')!(trustedEvent, { token: '' })
    ).toMatchObject({ ok: false })

    const savedGitea = (await handlers.get('gitea:saveCredential')!(
      trustedEvent,
      { token: 'unit-test-gitea', apiBaseUrl: 'https://git.example.test/' }
    )) as { ok: true; status: Record<string, unknown> }
    expect(savedGitea.ok).toBe(true)
    expect(savedGitea.status).toEqual({
      configured: true,
      hasStoredCredential: true,
      hasToken: true,
      apiBaseUrl: 'https://git.example.test',
      source: 'stored'
    })
    expect(JSON.stringify(savedGitea)).not.toContain('unit-test-gitea')
    expect(resetPreflightCache).toHaveBeenCalledTimes(3)

    await handlers.get('gitea:clearCredential')!(trustedEvent)
    expect(resetPreflightCache).toHaveBeenCalledTimes(4)
    expect(await handlers.get('gitea:credentialStatus')!(trustedEvent)).toMatchObject({
      configured: false,
      hasStoredCredential: false,
      source: 'none'
    })
  })

  it('rejects untrusted IPC senders across all 6 token forge credential handlers', async () => {
    const handlers = new Map<string, (event: unknown, ...args: unknown[]) => Promise<unknown>>()
    registerTokenForgeCredentialHandlers({
      handle: (channel, handler) => {
        handlers.set(
          channel,
          handler as (event: unknown, ...args: unknown[]) => Promise<unknown>
        )
      }
    })
    const untrustedEvent = makeMainFrameEvent(999)
    const subframeEvent = makeMainFrameEvent(1, true)
    for (const channel of [
      'azureDevOps:saveCredential',
      'azureDevOps:clearCredential',
      'azureDevOps:credentialStatus',
      'gitea:saveCredential',
      'gitea:clearCredential',
      'gitea:credentialStatus'
    ]) {
      await expect(handlers.get(channel)!(untrustedEvent, {})).rejects.toThrow(/Unauthorized/i)
      await expect(handlers.get(channel)!(subframeEvent, {})).rejects.toThrow(/Unauthorized/i)
    }

    // Also fail closed when no trusted UI renderer is mounted
    trustedSenderRef.current = null
    await expect(
      handlers.get('azureDevOps:credentialStatus')!(makeMainFrameEvent(1))
    ).rejects.toThrow(/Unauthorized/i)
  })
})

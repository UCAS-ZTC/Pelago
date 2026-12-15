// @vitest-environment happy-dom

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import {
  AzureDevOpsIntegrationCard,
  GiteaIntegrationCard
} from './token-source-control-integration-cards'

const mocks = vi.hoisted(() => ({
  refresh: vi.fn(),
  adoSave: vi.fn(),
  adoClear: vi.fn(),
  adoStatus: vi.fn(),
  giteaSave: vi.fn(),
  giteaClear: vi.fn(),
  giteaStatus: vi.fn()
}))

vi.mock('./source-control-preflight-card-status', () => ({
  usePreflightCardStatuses: () => ({
    statuses: {
      azureDevOpsStatus: 'not-configured',
      azureDevOpsAccount: null,
      azureDevOpsBaseUrl: null,
      giteaStatus: 'not-configured',
      giteaAccount: null,
      giteaBaseUrl: null,
      giteaTokenConfigured: false
    },
    unavailable: false,
    host: null,
    refresh: mocks.refresh
  })
}))

beforeEach(() => {
  vi.clearAllMocks()
  mocks.adoStatus.mockResolvedValue({
    configured: false,
    hasStoredCredential: false,
    hasPat: false,
    hasAccessToken: false,
    apiBaseUrl: null,
    username: null,
    source: 'none'
  })
  mocks.adoSave.mockResolvedValue({
    ok: true,
    status: {
      configured: true,
      hasStoredCredential: true,
      hasPat: true,
      hasAccessToken: false,
      apiBaseUrl: 'https://dev.azure.com/acme',
      username: null,
      source: 'stored'
    }
  })
  mocks.adoClear.mockResolvedValue(undefined)
  mocks.giteaStatus.mockResolvedValue({
    configured: false,
    hasStoredCredential: false,
    hasToken: false,
    apiBaseUrl: null,
    source: 'none'
  })
  mocks.giteaSave.mockResolvedValue({
    ok: true,
    status: {
      configured: true,
      hasStoredCredential: true,
      hasToken: true,
      apiBaseUrl: null,
      source: 'stored'
    }
  })
  mocks.giteaClear.mockResolvedValue(undefined)

  Object.assign(window, {
    api: {
      ...window.api,
      azureDevOps: {
        saveCredential: mocks.adoSave,
        clearCredential: mocks.adoClear,
        credentialStatus: mocks.adoStatus
      },
      gitea: {
        saveCredential: mocks.giteaSave,
        clearCredential: mocks.giteaClear,
        credentialStatus: mocks.giteaStatus
      }
    }
  })
})

afterEach(() => {
  cleanup()
})

describe('AzureDevOpsIntegrationCard and GiteaIntegrationCard in-app encrypted token forms', () => {
  it('saves and clears an Azure DevOps PAT in-app and triggers live preflight refresh', async () => {
    render(
      <TooltipProvider>
        <AzureDevOpsIntegrationCard />
      </TooltipProvider>
    )

    const tokenInput = await screen.findByLabelText('Azure DevOps token')
    const urlInput = screen.getByLabelText('Azure DevOps API URL')
    fireEvent.change(tokenInput, { target: { value: 'unit-test-pat' } })
    fireEvent.change(urlInput, { target: { value: 'https://dev.azure.com/acme' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save token' }))

    await waitFor(() => {
      expect(mocks.adoSave).toHaveBeenCalledWith({
        pat: 'unit-test-pat',
        apiBaseUrl: 'https://dev.azure.com/acme'
      })
    })
    expect(mocks.refresh).toHaveBeenCalledTimes(1)

    const clearBtn = await screen.findByRole('button', { name: 'Clear' })
    fireEvent.click(clearBtn)
    await waitFor(() => expect(mocks.adoClear).toHaveBeenCalledTimes(1))
    expect(mocks.refresh).toHaveBeenCalledTimes(2)
  })

  it('saves and clears a Gitea PAT in-app and triggers live preflight refresh', async () => {
    render(
      <TooltipProvider>
        <GiteaIntegrationCard />
      </TooltipProvider>
    )

    const tokenInput = await screen.findByLabelText('Gitea personal access token')
    fireEvent.change(tokenInput, { target: { value: 'unit-test-gitea' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save token' }))

    await waitFor(() => {
      expect(mocks.giteaSave).toHaveBeenCalledWith({ token: 'unit-test-gitea' })
    })
    expect(mocks.refresh).toHaveBeenCalledTimes(1)

    const clearBtn = await screen.findByRole('button', { name: 'Clear' })
    fireEvent.click(clearBtn)
    await waitFor(() => expect(mocks.giteaClear).toHaveBeenCalledTimes(1))
    expect(mocks.refresh).toHaveBeenCalledTimes(2)
  })
})

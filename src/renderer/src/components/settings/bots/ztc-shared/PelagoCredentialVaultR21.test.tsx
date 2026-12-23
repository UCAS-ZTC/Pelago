// @vitest-environment happy-dom
// Unit & component tests for R2-1 Credential Vault presets, proxy state, OAuth2 fields & connectivity test UI.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Dialog } from '@/components/ui/dialog'
import type { PelagoCredentialVaultSummary } from '../../../../../../shared/ztc-bots/pelago-credential-vault-schema'
import { findVaultServicePreset } from './pelago-credential-vault-presets'
import { inferInitialProbeConfig } from './pelago-credential-vault-probe'
import {
  applyPresetToVaultProxyState,
  initialVaultProxyFormState,
  validateAndBuildVaultProxyPayload
} from './pelago-credential-vault-proxy-state'
import { PelagoCredentialVaultForm } from './PelagoCredentialVaultForm'

const mocks = vi.hoisted(() => ({
  testConnectivity: vi.fn(),
  upsertEntry: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn()
}))

vi.mock('sonner', () => ({
  toast: {
    success: (...args: unknown[]) => mocks.toastSuccess(...args),
    error: (...args: unknown[]) => mocks.toastError(...args)
  }
}))

vi.mock('./pelago-credential-vault-client', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  return {
    ...actual,
    testPelagoVaultConnectivity: (...args: unknown[]) => mocks.testConnectivity(...args),
    upsertPelagoVaultEntry: (...args: unknown[]) => mocks.upsertEntry(...args)
  }
})

beforeEach(() => {
  vi.clearAllMocks()
})

afterEach(() => {
  cleanup()
})

describe('R2-1 vault proxy-state & probe inference helpers', () => {
  it('does not deadlock validation on hidden header/prefix fields when switching from query to bearer/basic', () => {
    const base = initialVaultProxyFormState(null)
    const queryWithDot = {
      ...base,
      proxyEnabled: true,
      allowedHostsText: 'api.example.com',
      authScheme: 'query' as const,
      headerName: 'api.key',
      headerPrefix: '\x07bad'
    }
    expect(validateAndBuildVaultProxyPayload(queryWithDot).proxyValid).toBe(true)

    // Switching to bearer hides headerName & headerPrefix; hidden invalid values must NOT deadlock Save/Test!
    const switchedToBearer = { ...queryWithDot, authScheme: 'bearer' as const }
    const res = validateAndBuildVaultProxyPayload(switchedToBearer)
    expect(res.invalidProxyHeader).toBe(false)
    expect(res.invalidHeaderPrefix).toBe(false)
    expect(res.proxyValid).toBe(true)
    expect(res.proxy?.headerName).toBeNull()
  })

  it('resets allowWriteMethods and allowPrivateNetwork when applying a service preset', () => {
    const dirtyState = {
      ...initialVaultProxyFormState(null),
      proxyEnabled: true,
      allowWriteMethods: true,
      allowPrivateNetwork: true
    }
    const github = findVaultServicePreset('github')!
    const next = applyPresetToVaultProxyState(dirtyState, github)
    expect(next.allowWriteMethods).toBe(false)
    expect(next.allowPrivateNetwork).toBe(false)
    expect(next.allowReadOnlyGraphql).toBe(true)
  })

  it('infers working edit-mode probe configs for saved Linear, Notion, Feishu, and null-URL entries', () => {
    const makeSaved = (overrides: Partial<PelagoCredentialVaultSummary>): PelagoCredentialVaultSummary => ({
      id: 'v-1',
      label: 'Saved',
      category: 'dev_service',
      serviceName: 'Svc',
      loginIdentifier: 'bot',
      url: null,
      notesNonSecret: null,
      tags: [],
      visibility: 'owner_only',
      authorizedDepartmentIds: [],
      authorizedBotIds: [],
      hasSecret: true,
      hasSecondarySecret: false,
      hasRecoveryNotes: false,
      createdAt: 1,
      updatedAt: 1,
      ...overrides
    })

    const linearProbe = inferInitialProbeConfig(
      makeSaved({
        url: 'https://api.linear.app/graphql',
        proxy: {
          enabled: true,
          allowedHosts: ['api.linear.app'],
          authScheme: 'header',
          headerName: 'Authorization',
          secretSlot: 'secretValue',
          allowWriteMethods: false,
          allowReadOnlyGraphql: true,
          allowPrivateNetwork: false
        }
      })
    )
    expect(linearProbe.probeMethod).toBe('POST')
    expect(linearProbe.probeBody).toContain('viewer')

    const notionProbe = inferInitialProbeConfig(
      makeSaved({
        url: 'https://api.notion.com',
        proxy: {
          enabled: true,
          allowedHosts: ['api.notion.com'],
          authScheme: 'bearer',
          headerName: null,
          secretSlot: 'secretValue',
          allowWriteMethods: false,
          allowPrivateNetwork: false
        }
      })
    )
    expect(notionProbe.probeUrl).toBe('https://api.notion.com/v1/users/me')
    expect(notionProbe.probeHeaders?.['Notion-Version']).toBe('2022-06-28')

    const nullUrlProbe = inferInitialProbeConfig(
      makeSaved({
        url: null,
        proxy: {
          enabled: true,
          allowedHosts: ['api.acme.dev'],
          authScheme: 'bearer',
          headerName: null,
          secretSlot: 'secretValue',
          allowWriteMethods: false,
          allowPrivateNetwork: false
        }
      })
    )
    expect(nullUrlProbe.probeUrl).toBe('https://api.acme.dev')
  })
})

describe('PelagoCredentialVaultForm R2-1 UI interactions', () => {
  it('prefills Feishu OAuth2 preset with blank App ID, auto-expands advanced mapping with custom header inputs, and invalidates test banner on same-length secret edit', async () => {
    mocks.testConnectivity.mockResolvedValue({
      ok: true,
      status: 200,
      latencyMs: 42,
      tokenExchangeOk: true,
      tokenExpiresInSec: 7200,
      snippet: '{"ok":true}',
      error: null
    })

    render(
      <Dialog open onOpenChange={() => {}}>
        <PelagoCredentialVaultForm
          editing={null}
          departments={[]}
          bots={[]}
          saving={false}
          onSavingChange={vi.fn()}
          onDirtyChange={vi.fn()}
          onRequestClose={vi.fn()}
          onForceClose={vi.fn()}
          onSaved={vi.fn(async () => {})}
        />
      </Dialog>
    )

    // Pick Feishu Open API preset
    const feishuChip = screen.getByRole('button', { name: /Feishu Open API/i })
    fireEvent.click(feishuChip)
    expect(feishuChip.getAttribute('aria-pressed')).toBe('true')

    // App ID must be blank (no fake cli_your_app_id placeholder literal!)
    const loginInput = document.getElementById('vault-login') as HTMLInputElement
    expect(loginInput.value).toBe('')
    fireEvent.change(loginInput, { target: { value: 'cli_real_app_123' } })

    // Advanced mapping auto-expanded and exposes OAuth2 custom header/prefix inputs
    expect(document.getElementById('vault-oauth-token-field')).toBeTruthy()
    expect(document.getElementById('vault-oauth-header-name')).toBeTruthy()
    expect(document.getElementById('vault-oauth-header-prefix')).toBeTruthy()

    // Enter primary secret & run connectivity test
    const secretInput = document.getElementById('vault-secret') as HTMLInputElement
    fireEvent.change(secretInput, { target: { value: 'sec_AAAA_1111' } })

    const testBtn = screen.getByRole('button', { name: /Test Connectivity/i })
    fireEvent.click(testBtn)
    await waitFor(() => {
      expect(screen.getByText(/Connection verified/i)).toBeTruthy()
    })

    // H1: Replacing secret with a DIFFERENT value of the EXACT SAME LENGTH must clear the stale success banner!
    fireEvent.change(secretInput, { target: { value: 'sec_BBBB_2222' } })
    expect(screen.queryByText(/Connection verified/i)).toBeNull()
  })
})

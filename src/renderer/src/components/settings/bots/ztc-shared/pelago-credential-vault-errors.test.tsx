// @vitest-environment happy-dom
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import pelagoEn from '../../../../../../shared/i18n/pelago-en.json'
import pelagoZhHant from '../../../../../../shared/i18n/pelago-zh-Hant.json'
import pelagoZh from '../../../../../../shared/i18n/pelago-zh.json'
import type * as VaultClient from './pelago-credential-vault-client'
import type { PelagoVaultListResponse } from './pelago-credential-vault-client'
import {
  formatPelagoVaultError,
  formatPelagoVaultUnavailableReason
} from './pelago-credential-vault-errors'
import { ConfirmationDialogProvider } from '@/components/dismiss/confirmation/confirmation-dialog'
import { ToolsPage } from '@/components/tools-page/ToolsPage'

function lookupOverlay(catalog: Record<string, unknown>, key: string): string | undefined {
  let cur: unknown = catalog
  for (const part of key.split('.')) {
    if (!cur || typeof cur !== 'object' || !(part in cur)) {
      return undefined
    }
    cur = (cur as Record<string, unknown>)[part]
  }
  return typeof cur === 'string' ? cur : undefined
}

const makeTranslator = (catalog: Record<string, unknown>) => (key: string, fallback: string) =>
  lookupOverlay(catalog, key) ?? fallback

const tEn = makeTranslator(pelagoEn)
const tZh = makeTranslator(pelagoZh)
const tZhHant = makeTranslator(pelagoZhHant)

let activeTranslator = tZh
const listEntriesMock = vi.fn<() => Promise<PelagoVaultListResponse>>()

vi.mock('@/i18n/use-translate', () => ({
  useTranslate: () => activeTranslator,
  useIntlLocale: () => 'zh-CN'
}))

vi.mock('@/components/pelago-org/pelago-org-client', () => ({
  fetchPelagoOrgState: vi.fn(async () => ({ departments: [] })),
  usePelagoOrgState: () => ({ state: null, refresh: vi.fn() }),
  decidePelagoProposal: vi.fn()
}))

vi.mock('@/lib/company-tool/use-company-tool-rows', () => ({
  useCompanyToolRows: () => ({ rows: [], readAt: 0, failed: false, unread: [], reload: async () => undefined })
}))

vi.mock('@/runtime/rpc/calls/runtime-rpc-call', async (original) => ({
  ...(await original<object>()),
  callRuntimeRpc: async (_target: unknown, method: string) =>
    method === 'mcpServers.list' ? { servers: [], agentFiles: {} } : { servers: [] }
}))

vi.mock('./pelago-credential-vault-client', async (importOriginal) => {
  const actual = await importOriginal<typeof VaultClient>()
  return {
    ...actual,
    listPelagoVaultEntries: () => listEntriesMock(),
    listPelagoVaultAudit: vi.fn(async () => ({ audits: [] })),
    deletePelagoVaultEntry: vi.fn(async () => ({ deleted: true }))
  }
})

beforeEach(() => {
  activeTranslator = tZh
  listEntriesMock.mockReset()
})

afterEach(() => {
  cleanup()
})

describe('formatPelagoVaultUnavailableReason', () => {
  it('maps mock keychain mode to localized trilingual guidance', () => {
    const mockState = {
      protection: { kind: 'none' as const, reason: 'Mock keychain mode is active.' },
      reason: 'OS encryption is running in mock keychain mode; refusing to unlock vault.'
    }

    expect(formatPelagoVaultUnavailableReason(mockState, tEn)).toBe(
      pelagoEn.ztc.vault.mockKeychainUnavailable
    )
    expect(formatPelagoVaultUnavailableReason(mockState, tZh)).toBe(
      pelagoZh.ztc.vault.mockKeychainUnavailable
    )
    expect(formatPelagoVaultUnavailableReason(mockState, tZhHant)).toBe(
      pelagoZhHant.ztc.vault.mockKeychainUnavailable
    )
    expect(formatPelagoVaultUnavailableReason(mockState, tZh)).not.toContain('refusing to unlock')
  })

  it('maps unavailable OS keychain / DPAPI and Linux basic_text / host-key gaps without Orca leaks', () => {
    const unavailable = {
      protection: null,
      reason: 'OS keychain / DPAPI encryption is unavailable on this host.'
    }
    expect(formatPelagoVaultUnavailableReason(unavailable, tZh)).toBe(
      pelagoZh.ztc.vault.keychainUnavailable
    )
    expect(formatPelagoVaultUnavailableReason(unavailable, tZhHant)).toBe(
      pelagoZhHant.ztc.vault.keychainUnavailable
    )

    const linuxBasicText = {
      protection: {
        kind: 'none' as const,
        reason:
          'Secrets are obfuscated with a built-in key, not protected by the OS keyring. Install and unlock gnome-keyring or kwallet, then restart Orca, to seal them properly.'
      },
      reason:
        'Secrets are obfuscated with a built-in key, not protected by the OS keyring. Install and unlock gnome-keyring or kwallet, then restart Orca, to seal them properly.'
    }
    const localizedLinux = formatPelagoVaultUnavailableReason(linuxBasicText, tZh)
    expect(localizedLinux).toBe(pelagoZh.ztc.vault.keyringObfuscated)
    expect(localizedLinux).not.toContain('Orca')

    const hostKeyOnly = {
      protection: { kind: 'host-key' as const, warning: 'Host-key only on headless server.' },
      reason: 'Host-key only on headless server.'
    }
    expect(formatPelagoVaultUnavailableReason(hostKeyOnly, tZhHant)).toBe(
      pelagoZhHant.ztc.vault.hostKeyOnly
    )
  })
})

describe('formatPelagoVaultError', () => {
  it('maps RPC keychain, owner-only, and payment errors to localized copy', () => {
    expect(
      formatPelagoVaultError(
        new Error('OS encryption is running in mock keychain mode; refusing to unlock vault.'),
        tZh,
        'fallback'
      )
    ).toBe(pelagoZh.ztc.vault.mockKeychainUnavailable)

    expect(
      formatPelagoVaultError(
        new Error('OS encryption is unavailable. Refusing to save credentials unencrypted.'),
        tZhHant,
        'fallback'
      )
    ).toBe(pelagoZhHant.ztc.vault.keychainUnavailable)

    expect(
      formatPelagoVaultError(
        new Error('Only the local desktop owner can access the Pelago Credential Vault.'),
        tZh,
        'fallback'
      )
    ).toBe(pelagoZh.ztc.vault.localOwnerOnlyError)

    expect(formatPelagoVaultError(null, tZh, '加载失败')).toBe('加载失败')

    // R2-1 OAuth2 field, host allowlist & dual-header error localization across locales
    expect(
      formatPelagoVaultError(
        'Invalid OAuth2 token response field path: "__proto__".',
        tZh,
        'fallback'
      )
    ).toBe(pelagoZh.pelago.vault.oauthFieldsInvalidError)
    expect(
      formatPelagoVaultError(
        'Target host "evil.example" is not in this credential\'s bound allowedHosts (api.github.com).',
        tZhHant,
        'fallback'
      )
    ).toBe(pelagoZhHant.pelago.vault.probeUrlOutOfScopeError)
    expect(
      formatPelagoVaultError(
        'Primary and secondary auth header names must be distinct.',
        tZh,
        'fallback'
      )
    ).toBe(pelagoZh.pelago.vault.distinctHeadersError)
  })
})

describe('the page of the tools with a locked vault', () => {
  const show = (): void =>
    void render(
      <ConfirmationDialogProvider>
        <ToolsPage />
      </ConfirmationDialogProvider>
    )

  it('renders localized Chinese mock-keychain guidance and keeps write controls disabled', async () => {
    listEntriesMock.mockResolvedValue({
      available: false,
      protection: { kind: 'none', reason: 'Mock keychain mode is active.' },
      reason: 'OS encryption is running in mock keychain mode; refusing to unlock vault.',
      entries: []
    })
    show()
    await waitFor(() => {
      expect(screen.getByText(pelagoZh.ztc.vault.mockKeychainUnavailable, { exact: false })).toBeTruthy()
    })
    expect(screen.queryByText(/refusing to unlock vault/i)).toBeNull()
    for (const name of [pelagoZh.pelago.companyTool.add, pelagoZh.pelago.tools.keyRecord]) {
      for (const button of screen.getAllByRole<HTMLButtonElement>('button', { name })) {
        expect(button.disabled).toBe(true)
      }
    }
  })

  it('renders localized Traditional Chinese keychain unavailable guidance when OS DPAPI is off', async () => {
    activeTranslator = tZhHant
    listEntriesMock.mockResolvedValue({
      available: false,
      protection: null,
      reason: 'OS keychain / DPAPI encryption is unavailable on this host.',
      entries: []
    })
    show()
    await waitFor(() => {
      expect(screen.getByText(pelagoZhHant.ztc.vault.keychainUnavailable, { exact: false })).toBeTruthy()
    })
    expect(screen.queryByText(/DPAPI encryption is unavailable on this host/i)).toBeNull()
  })
})

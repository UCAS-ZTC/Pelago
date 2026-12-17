// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PelagoCredentialVaultSummary } from '../../../../../../shared/ztc-bots/pelago-credential-vault-schema'

const mocks = vi.hoisted(() => ({
  copySecret: vi.fn(),
  revealSecret: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn()
}))

vi.mock('sonner', () => ({
  toast: {
    success: (...args: unknown[]) => mocks.toastSuccess(...args),
    error: (...args: unknown[]) => mocks.toastError(...args)
  }
}))
vi.mock('./pelago-credential-vault-client', () => ({
  copyPelagoVaultSecret: (...args: unknown[]) => mocks.copySecret(...args),
  revealPelagoVaultSecret: (...args: unknown[]) => mocks.revealSecret(...args),
  vaultCategoryLabel: (cat: string) => cat
}))

import { PelagoCredentialVaultEntryCard } from './PelagoCredentialVaultEntryCard'

const SAMPLE_ENTRY: PelagoCredentialVaultSummary = {
  id: 'v-1',
  label: 'Work Gmail',
  category: 'email',
  serviceName: 'Google',
  loginIdentifier: 'ops@acme.io',
  url: 'https://mail.google.com',
  notesNonSecret: 'Primary inbox',
  tags: [],
  visibility: 'owner_only',
  authorizedDepartmentIds: [],
  authorizedBotIds: [],
  hasSecret: true,
  hasSecondarySecret: false,
  hasRecoveryNotes: true,
  createdAt: 1,
  updatedAt: 1
}

const originalApi = (window as { api?: unknown }).api

beforeEach(() => {
  vi.clearAllMocks()
})

afterEach(() => {
  cleanup()
  ;(window as { api?: unknown }).api = originalApi
})

describe('PelagoCredentialVaultEntryCard copy fallback & recoveryNotes button (P2-46)', () => {
  it('does not falsely claim auto-clear when falling back to navigator.clipboard.writeText and copies recoveryNotes via bots.vault.copySecret', async () => {
    const clipboardWrite = vi.fn(async () => {})
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: clipboardWrite },
      configurable: true
    })
    ;(window as { api?: unknown }).api = undefined
    const syntheticNote = ['backup', 'code', '778899'].join('-')
    mocks.copySecret.mockResolvedValue({
      copied: true,
      value: syntheticNote,
      clearAfterSeconds: 30
    })

    render(
      <PelagoCredentialVaultEntryCard
        entry={SAMPLE_ENTRY}
        deptNameById={new Map()}
        botNameById={new Map()}
        onEdit={vi.fn()}
        onDelete={vi.fn(async () => {})}
      />
    )

    const recoveryBtn = screen.getByRole('button', { name: /Copy 2FA \/ Note/i })
    fireEvent.click(recoveryBtn)

    await waitFor(() => {
      expect(mocks.copySecret).toHaveBeenCalledWith('v-1', 'recoveryNotes', undefined)
      expect(clipboardWrite).toHaveBeenCalledWith(syntheticNote)
      expect(mocks.toastSuccess).toHaveBeenCalledWith(
        expect.not.stringMatching(/auto-clears in 30s/i)
      )
    })
  })

  it('announces auto-clear when writeSecretClipboardText confirms clearsLater: true', async () => {
    const writeSecret = vi.fn(async () => ({ clearsLater: true }))
    ;(window as { api?: unknown }).api = { ui: { writeSecretClipboardText: writeSecret } }
    const syntheticPass = ['pass', 'word', '1234'].join('-')
    mocks.copySecret.mockResolvedValue({
      copied: true,
      value: syntheticPass,
      clearAfterSeconds: 30
    })

    render(
      <PelagoCredentialVaultEntryCard
        entry={SAMPLE_ENTRY}
        deptNameById={new Map()}
        botNameById={new Map()}
        onEdit={vi.fn()}
        onDelete={vi.fn(async () => {})}
      />
    )

    fireEvent.click(screen.getByRole('button', { name: /Copy Password/i }))
    await waitFor(() => {
      expect(writeSecret).toHaveBeenCalledWith(syntheticPass, { clearAfterMs: 30_000 })
      expect(mocks.toastSuccess).toHaveBeenCalledWith(expect.stringMatching(/auto-clears in 30s/i))
    })
  })
})

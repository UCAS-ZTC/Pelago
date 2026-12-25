// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PelagoCredentialVaultDialog } from './PelagoCredentialVaultDialog'

afterEach(() => {
  cleanup()
})

describe('[R1-37] PelagoCredentialVaultDialog fixed header/footer, close button & 2-col alignment', () => {
  it('renders close button, keeps DialogFooter outside the scroll body, and aligns 2-col field grids', () => {
    render(
      <PelagoCredentialVaultDialog
        open
        editing={null}
        departments={[]}
        bots={[]}
        onClose={vi.fn()}
        onSaved={vi.fn(async () => undefined)}
      />
    )

    const dialogContent = document.querySelector('[data-slot="dialog-content"]')
    expect(dialogContent).not.toBeNull()

    const closeBtn = dialogContent?.querySelector('[data-slot="dialog-close"]')
    expect(closeBtn).not.toBeNull()

    const scrollBody = dialogContent?.querySelector('.overflow-y-auto')
    expect(scrollBody).not.toBeNull()

    const footer = dialogContent?.querySelector('[data-slot="dialog-footer"]')
    expect(footer).not.toBeNull()
    expect(scrollBody?.contains(footer!)).toBe(false)

    const twoColGrids = dialogContent?.querySelectorAll('.sm\\:grid-cols-2') ?? []
    expect(twoColGrids.length).toBeGreaterThanOrEqual(2)
    for (const grid of twoColGrids) {
      expect(grid.className).toContain('items-end')
    }

    expect(screen.getByText(/Add Credential Entry/i)).toBeTruthy()
    expect(screen.getByRole('button', { name: /Save Encrypted/i })).toBeTruthy()
  })
})

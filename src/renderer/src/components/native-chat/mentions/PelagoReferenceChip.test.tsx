// @vitest-environment happy-dom
// Component & markdown tests for PelagoReferenceChip, PelagoReferenceMentionRow, and pelago:// markdown mention chips.
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { withBoundBotMentions } from '../native-chat-markdown-mentions'
import { PelagoReferenceChip } from './PelagoReferenceChip'
import { PelagoReferenceMentionRow } from './PelagoReferenceMentionRow'

vi.mock('@/runtime/rpc/calls/runtime-rpc-call', () => ({
  callRuntimeRpc: vi.fn()
}))

describe('W2-03: PelagoReferenceChip & PelagoReferenceMentionRow UI', () => {
  it('renders compact semantic-token chip and resolves <=600-char pointer preview on click', async () => {
    vi.mocked(callRuntimeRpc).mockResolvedValueOnce({
      resolved: {
        uri: 'pelago://sop/sop-release',
        kind: 'sop',
        id: 'sop-release',
        exists: true,
        title: 'Release Verification SOP',
        subtitle: '4 stages | enabled',
        summary: 'Runs preflight checks and release feed validation.',
        pointerCard: '@Release -> pelago://sop/sop-release [sop]'
      }
    })

    render(
      <PelagoReferenceChip uri="pelago://sop/sop-release" label="Release Verification SOP" />
    )
    const button = screen.getByRole('button', { name: /Release Verification SOP/i })
    expect(button.getAttribute('data-pelago-reference-chip')).toBe('sop')
    expect(button.getAttribute('data-pelago-reference-uri')).toBe('pelago://sop/sop-release')

    fireEvent.click(button)
    await waitFor(() => {
      expect(screen.getByText('Runs preflight checks and release feed validation.')).toBeTruthy()
    })
    expect(callRuntimeRpc).toHaveBeenCalledWith(expect.anything(), 'pelago.references.resolve', {
      uri: 'pelago://sop/sop-release',
      full: false
    })
  })

  it('renders scratch clip row with kind badge and enables markdown mention detection for pelago:// links', () => {
    render(
      <PelagoReferenceMentionRow
        candidate={{
          uri: 'pelago://scratch/scr-abc123',
          kind: 'scratch',
          id: 'scr-abc123',
          title: 'Pricing Notes',
          subtitle: 'text | 28m left'
        }}
      />
    )
    expect(screen.getByText('Pricing Notes')).toBeTruthy()
    expect(screen.getByText('text | 28m left')).toBeTruthy()
    expect(withBoundBotMentions(null, 'Check @[Pricing Notes](pelago://scratch/scr-abc123)')).toEqual([])
  })
})

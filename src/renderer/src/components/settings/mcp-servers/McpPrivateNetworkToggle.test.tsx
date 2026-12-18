// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Dialog, DialogContent } from '@/components/ui/dialog'
import { McpCustomServerStep } from './McpCustomServerStep'
import { McpPrivateNetworkToggle } from './McpPrivateNetworkToggle'

vi.mock('./mcp-server-agents', () => ({
  useMcpHostPlatform: () => 'linux'
}))

afterEach(cleanup)

describe('[P2-42 & P2 D-10] McpPrivateNetworkToggle & McpCustomServerStep layout', () => {
  it('renders private network label and toggles checked state', () => {
    const onChange = vi.fn()
    render(<McpPrivateNetworkToggle checked={false} onChange={onChange} />)

    const checkbox = screen.getByRole('checkbox')
    expect(checkbox.getAttribute('aria-checked')).toBe('false')
    fireEvent.click(checkbox)
    expect(onChange).toHaveBeenCalledWith(true)
  })

  it('[P2 D-10] renders Allow private / LAN network access checkbox ABOVE Cancel and Add footer buttons', () => {
    render(
      <Dialog open>
        <DialogContent aria-describedby={undefined}>
          <McpCustomServerStep
            target={{ kind: 'local' }}
            servers={[]}
            onAdded={vi.fn()}
            onCancel={vi.fn()}
          />
        </DialogContent>
      </Dialog>
    )

    const checkbox = screen.getByRole('checkbox', { name: /Allow private \/ LAN network access/i })
    const cancelBtn = screen.getByRole('button', { name: 'Cancel' })
    const addBtn = screen.getByRole('button', { name: 'Add' })

    expect(Boolean(checkbox.compareDocumentPosition(cancelBtn) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(
      true
    )
    expect(Boolean(checkbox.compareDocumentPosition(addBtn) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(
      true
    )
  })
})

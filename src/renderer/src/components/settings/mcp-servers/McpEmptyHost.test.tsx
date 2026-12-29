// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useSettingsHostLabel } from '../host-scope/use-host-setting'
import { McpEmptyHost } from './McpEmptyHost'

vi.mock('@/runtime/mcp-servers/mcp-servers-client', () => ({
  readMcpServerList: vi.fn(async () => ({ servers: [] }))
}))

afterEach(cleanup)

function HostLabelProbe(): React.JSX.Element {
  return <span data-testid="host-label">{useSettingsHostLabel({ kind: 'local' })}</span>
}

describe('McpEmptyHost & useSettingsHostLabel plain copy', () => {
  it('returns localized This computer label instead of raw Local Windows for the local host', () => {
    render(<HostLabelProbe />)
    expect(screen.getByTestId('host-label').textContent).toBe('This computer')
  })

  it('explains what connected tools (MCP) do and shows the Add tool action in the empty state', () => {
    render(
      <McpEmptyHost
        target={{ kind: 'local' }}
        hostName="This computer"
        copying={false}
        refreshing={false}
        onAdd={vi.fn()}
        onRefresh={vi.fn()}
        onCopyFromLocal={vi.fn()}
      />
    )

    expect(screen.getByText('No connected tools on This computer yet')).toBeTruthy()
    expect(screen.getByText(/Once you connect a tool \(MCP\)/i)).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Add tool' })).toBeTruthy()
  })
})

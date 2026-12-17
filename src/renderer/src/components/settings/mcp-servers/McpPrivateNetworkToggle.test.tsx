// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { McpPrivateNetworkToggle } from './McpPrivateNetworkToggle'

afterEach(cleanup)

describe('[P2-42] McpPrivateNetworkToggle', () => {
  it('renders private network label and toggles checked state', () => {
    const onChange = vi.fn()
    render(<McpPrivateNetworkToggle checked={false} onChange={onChange} />)

    const checkbox = screen.getByRole('checkbox')
    expect(checkbox.getAttribute('aria-checked')).toBe('false')
    fireEvent.click(checkbox)
    expect(onChange).toHaveBeenCalledWith(true)
  })
})

// @vitest-environment happy-dom
import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { Switch } from './switch'

afterEach(() => {
  cleanup()
})

describe('[R1-40] Switch semantic theme-token styling', () => {
  it('uses CSS custom properties for checked/unchecked track and thumb instead of hardcoded bg-foreground', () => {
    const { container, rerender } = render(<Switch checked aria-label="Toggle feature" />)
    const root = container.querySelector('[data-slot="switch"]') as HTMLElement
    const thumb = container.querySelector('[data-slot="switch-thumb"]') as HTMLElement

    expect(root.className).toContain('--switch-checked-bg')
    expect(root.className).toContain('--switch-unchecked-bg')
    expect(root.className).not.toContain('data-[state=checked]:bg-foreground')
    expect(thumb.className).toContain('--switch-checked-thumb')

    rerender(<Switch checked={false} pending="turning-on" aria-label="Toggle feature" />)
    expect(root.className).toContain('opacity-70')
  })
})

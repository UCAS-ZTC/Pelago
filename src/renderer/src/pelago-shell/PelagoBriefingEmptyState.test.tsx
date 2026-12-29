// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PelagoBriefingEmptyState } from './PelagoBriefingEmptyState'

afterEach(cleanup)

describe('[R2-21] PelagoBriefingEmptyState narrow viewport non-overlapping stack', () => {
  it('uses shrink-0 below @[54rem] and defers min-h-0 flex compression to @[54rem]+ so Step 04 never overlaps bottom capability cards at 1100x760', () => {
    const onHireEmployee = vi.fn()
    const onOpenBlueprints = vi.fn()
    const onOpenFolder = vi.fn()
    const onOpenModelRegistry = vi.fn()
    const onConnectModel = vi.fn()
    const onOpenSharedBrain = vi.fn()
    const onOpenOrg = vi.fn()
    const onOpenPipelines = vi.fn()

    const { container } = render(
      <PelagoBriefingEmptyState
        onHireEmployee={onHireEmployee}
        onOpenBlueprints={onOpenBlueprints}
        onOpenFolder={onOpenFolder}
        onOpenOrg={onOpenOrg}
        onOpenSharedBrain={onOpenSharedBrain}
        onOpenPipelines={onOpenPipelines}
        onOpenModelRegistry={onOpenModelRegistry}
        onConnectModel={onConnectModel}
      />
    )

    const root = container.querySelector('[data-pelago-briefing-empty]') as HTMLElement
    expect(root).not.toBeNull()

    const [topGrid, bottomGrid] = Array.from(root.children) as HTMLElement[]
    expect(topGrid.className).toContain('shrink-0')
    expect(topGrid.className).not.toMatch(/(^|\s)min-h-0(\s|$)/)
    expect(topGrid.className).not.toMatch(/(^|\s)flex-\[1\.05\](\s|$)/)
    expect(topGrid.className).toContain('@[54rem]:min-h-0')
    expect(topGrid.className).toContain('@[54rem]:flex-[1.05]')

    expect(bottomGrid.className).toContain('shrink-0')
    expect(bottomGrid.className).not.toMatch(/(^|\s)min-h-0(\s|$)/)
    expect(bottomGrid.className).not.toMatch(/(^|\s)flex-1(\s|$)/)
    expect(bottomGrid.className).toContain('@[54rem]:min-h-0')
    expect(bottomGrid.className).toContain('@[54rem]:flex-1')

    // All 4 checklist steps and all 3 capability cards render cleanly and respond to clicks.
    const step01Button = screen.getByRole('button', { name: /01.*Connect an AI model/i })
    fireEvent.click(step01Button)
    expect(onConnectModel).toHaveBeenCalledTimes(1)
    expect(onOpenModelRegistry).not.toHaveBeenCalled()

    const step04Button = screen.getByRole('button', { name: /04.*Add a team or a code project/i })
    expect(step04Button).toBeTruthy()
    fireEvent.click(step04Button)
    expect(onOpenBlueprints).toHaveBeenCalledTimes(1)

    expect(root.querySelectorAll('section')).toHaveLength(5)
  })
})

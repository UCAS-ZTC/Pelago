// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { Bot } from '../../../../shared/bot-types'
import type { PelagoPipelineDefinition } from '../../../../shared/ztc-bots/pelago-pipeline-contract'
import { PelagoPipelineBlueprintsStrip } from './PelagoPipelineBlueprintsStrip'
import { PelagoPipelineCard } from './PelagoPipelineCard'
import { PELAGO_PIPELINE_BLUEPRINTS } from './pelago-pipeline-blueprints'
import { upsertPelagoPipeline } from './pelago-pipelines-client'

vi.mock('./pelago-pipelines-client', () => ({
  upsertPelagoPipeline: vi.fn(async () => ({ proposed: false }))
}))

afterEach(cleanup)

it('keeps manual run unavailable until an unstaffed saved blueprint can resolve its employee', () => {
  const onRun = vi.fn()
  const pipeline = {
    enabled: false,
    maxTotalCostUsd: null,
    rootNode: PELAGO_PIPELINE_BLUEPRINTS[0]!.buildRootNode({ scout: '$chief' })
  } as PelagoPipelineDefinition
  const card = (bots: Bot[]) => (
    <PelagoPipelineCard
      pipeline={pipeline}
      lastRun={null}
      bots={bots}
      offline={false}
      runningBusy={false}
      onRun={onRun}
      onToggle={vi.fn()}
      onEdit={vi.fn()}
      onDuplicate={vi.fn()}
      onExport={vi.fn()}
      onDelete={vi.fn()}
      onInspectRun={vi.fn()}
    />
  )
  const { rerender } = render(card([]))
  const button = screen.getByRole('button', { name: 'Run' })
  expect(button.hasAttribute('disabled')).toBe(true)
  expect(screen.getByText(/assign an active employee/i)).toBeTruthy()
  rerender(card([{ id: 'c1', name: 'Chief', org: { role: 'chief' } } as Bot]))
  fireEvent.click(button)
  expect(onRun).toHaveBeenCalledOnce()
})

it('allows saving an unstaffed blueprint disabled and only runs with an active role', async () => {
  const strip = (bots: Bot[]) => (
    <PelagoPipelineBlueprintsStrip
      bots={bots}
      existingIds={new Set()}
      target={{ kind: 'local' }}
      offline={false}
      onDeployed={vi.fn()}
    />
  )
  const { rerender } = render(strip([]))
  fireEvent.click(screen.getAllByRole('button', { name: 'Use Blueprint' })[0]!)
  const run = await screen.findByRole('button', { name: 'Create & Run Now' })
  expect(run.hasAttribute('disabled')).toBe(true)
  const chief = { id: 'c1', name: 'Chief', org: { role: 'chief' } } as Bot
  rerender(strip([chief]))
  expect(run.hasAttribute('disabled')).toBe(false)
  rerender(strip([{ ...chief, paused: true }]))
  expect(run.hasAttribute('disabled')).toBe(true)
  fireEvent.click(screen.getByRole('button', { name: 'Create Pipeline' }))
  await waitFor(() => {
    expect(upsertPelagoPipeline).toHaveBeenCalledWith(expect.objectContaining({ enabled: false }), {
      kind: 'local'
    })
  })
})

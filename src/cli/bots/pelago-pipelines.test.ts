import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { HandlerContext } from '../dispatch/dispatch'
import { RuntimeClientError } from '../runtime/connection/types'
import { PELAGO_PIPELINE_HANDLERS } from './pelago-pipelines'

function makeFlags(values: Record<string, string | boolean>): Map<string, string | boolean> {
  return new Map(Object.entries(values))
}

describe('PELAGO_PIPELINE_HANDLERS not_found exit contract (I-05)', () => {
  let logSpy: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
  })

  afterEach(() => {
    logSpy.mockRestore()
  })

  it('throws RuntimeClientError("not_found") on bot pipeline show when pipeline is null', async () => {
    const client = {
      call: vi.fn().mockResolvedValue({ result: { pipeline: null } })
    } as unknown as HandlerContext['client']

    await expect(
      PELAGO_PIPELINE_HANDLERS['bot pipeline show']!({
        flags: makeFlags({ 'pipeline-id': 'pipe_missing' }),
        client,
        json: false
      } as never)
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof RuntimeClientError &&
        err.code === 'not_found' &&
        err.message.includes('pipe_missing')
    )
    expect(logSpy).not.toHaveBeenCalled()
  })

  it('throws RuntimeClientError("not_found") on bot pipeline remove when not removed and not proposed', async () => {
    const client = {
      call: vi.fn().mockResolvedValue({ result: { removed: false, proposed: false } })
    } as unknown as HandlerContext['client']

    await expect(
      PELAGO_PIPELINE_HANDLERS['bot pipeline remove']!({
        flags: makeFlags({ 'pipeline-id': 'pipe_missing' }),
        client,
        json: true
      } as never)
    ).rejects.toMatchObject({ code: 'not_found', message: 'Pipeline not found: pipe_missing' })

    // Queued governance proposal is NOT a not_found error.
    const proposedClient = {
      call: vi.fn().mockResolvedValue({ result: { removed: false, proposed: true } })
    } as unknown as HandlerContext['client']
    await PELAGO_PIPELINE_HANDLERS['bot pipeline remove']!({
      flags: makeFlags({ 'pipeline-id': 'pipe_pending' }),
      client: proposedClient,
      json: false
    } as never)
    expect(logSpy).toHaveBeenCalledWith('Pipeline removal queued for owner approval.')
  })

  it.each([
    ['bot pipeline status', { run: null, steps: [], trajectory: [] }],
    ['bot pipeline pause', { run: null }],
    ['bot pipeline resume', { run: null }],
    ['bot pipeline cancel', { run: null }]
  ])('throws RuntimeClientError("not_found") on %s when run is null', async (command, rpcResult) => {
    const client = {
      call: vi.fn().mockResolvedValue({ result: rpcResult })
    } as unknown as HandlerContext['client']

    await expect(
      PELAGO_PIPELINE_HANDLERS[command]!({
        flags: makeFlags({ 'run-id': 'run_missing' }),
        client,
        json: false
      } as never)
    ).rejects.toMatchObject({ code: 'not_found', message: 'Run not found: run_missing' })
    expect(logSpy).not.toHaveBeenCalled()
  })
})

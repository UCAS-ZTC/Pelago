// Unit tests for CLI v0.1.8 SOP pipeline commands (`bot pipeline compare`, `schedule`, `eval-apply`).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { HandlerContext } from '../dispatch/dispatch'
import { PELAGO_PIPELINE_V018_HANDLERS } from './pelago-pipelines-v018'

function makeFlags(values: Record<string, string | boolean>): Map<string, string | boolean> {
  return new Map(Object.entries(values))
}

describe('PELAGO_PIPELINE_V018_HANDLERS', () => {
  let logSpy: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
  })

  afterEach(() => {
    logSpy.mockRestore()
  })

  it('dispatches `bot pipeline compare` with step-level override', async () => {
    const call = vi.fn().mockResolvedValue({
      result: {
        report: {
          evalId: 'peval_abc123',
          cases: [{ baselineRunId: 'run_1' }, { baselineRunId: 'run_2' }]
        }
      }
    })
    const client = { call } as unknown as HandlerContext['client']
    await PELAGO_PIPELINE_V018_HANDLERS['bot pipeline compare']!({
      flags: makeFlags({
        'pipeline-id': 'pipe_demo',
        runs: 'run_1, run_2',
        tier: 'economy',
        step: 'step_extract'
      }),
      client,
      json: false
    } as never)

    expect(call).toHaveBeenCalledWith(
      'pelago.pipelines.eval.compare',
      expect.objectContaining({
        pipelineId: 'pipe_demo',
        baselineRunIds: ['run_1', 'run_2'],
        overrides: [{ targetKind: 'step', targetId: 'step_extract', tier: 'economy' }]
      })
    )
    expect(logSpy).toHaveBeenCalledWith(expect.stringContaining('peval_abc123'))
  })

  it('rejects `bot pipeline schedule` when both --cron and --off are passed', async () => {
    const client = { call: vi.fn() } as unknown as HandlerContext['client']
    await expect(
      PELAGO_PIPELINE_V018_HANDLERS['bot pipeline schedule']!({
        flags: makeFlags({ 'pipeline-id': 'pipe_demo', cron: '@daily', off: true }),
        client,
        json: false
      } as never)
    ).rejects.toThrow(/not both/i)
  })

  it('sets and clears cron schedule via `bot pipeline schedule`', async () => {
    const call = vi
      .fn()
      .mockResolvedValueOnce({
        result: {
          pipeline: { pipelineId: 'pipe_demo' },
          nextRunAt: Date.parse('2026-04-02T01:00:00.000Z'),
          proposed: false
        }
      })
      .mockResolvedValueOnce({
        result: {
          pipeline: { pipelineId: 'pipe_demo' },
          nextRunAt: null,
          proposed: false
        }
      })
    const client = { call } as unknown as HandlerContext['client']

    await PELAGO_PIPELINE_V018_HANDLERS['bot pipeline schedule']!({
      flags: makeFlags({ 'pipeline-id': 'pipe_demo', cron: '@weekdays', tz: 'Asia/Shanghai' }),
      client,
      json: false
    } as never)
    expect(call).toHaveBeenNthCalledWith(
      1,
      'pelago.pipelines.schedule.set',
      expect.objectContaining({
        pipelineId: 'pipe_demo',
        schedule: {
          enabled: true,
          cron: '@weekdays',
          timezone: 'Asia/Shanghai',
          skipIfRunning: true
        }
      })
    )

    await PELAGO_PIPELINE_V018_HANDLERS['bot pipeline schedule']!({
      flags: makeFlags({ 'pipeline-id': 'pipe_demo', off: true }),
      client,
      json: false
    } as never)
    expect(call).toHaveBeenNthCalledWith(
      2,
      'pelago.pipelines.schedule.set',
      expect.objectContaining({
        pipelineId: 'pipe_demo',
        schedule: null
      })
    )
  })

  it('applies winning eval overrides via `bot pipeline eval-apply`', async () => {
    const call = vi.fn().mockResolvedValue({
      result: {
        pipeline: { pipelineId: 'pipe_demo', version: 4 },
        updatedStepIds: ['step_a', 'step_b']
      }
    })
    const client = { call } as unknown as HandlerContext['client']
    await PELAGO_PIPELINE_V018_HANDLERS['bot pipeline eval-apply']!({
      flags: makeFlags({ 'eval-id': 'peval_xyz', steps: 'step_a, step_b', reason: '28% cheaper' }),
      client,
      json: false
    } as never)

    expect(call).toHaveBeenCalledWith(
      'pelago.pipelines.eval.apply',
      expect.objectContaining({
        evalId: 'peval_xyz',
        stepIds: ['step_a', 'step_b'],
        reason: '28% cheaper'
      })
    )
    expect(logSpy).toHaveBeenCalledWith(expect.stringContaining('v4 (2 step(s) updated)'))
  })
})

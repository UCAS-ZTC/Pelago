// CLI handlers for v0.1.8 SOP pipeline commands: `bot pipeline schedule` and `bot pipeline eval-apply`.
import type {
  PelagoPipelineDefinition,
  PelagoPipelineEvalReport
} from '../../shared/ztc-bots/pelago-pipeline-contract'
import { getBooleanFlag, getOptionalStringFlag } from '../arguments/flags'
import type { CommandHandler } from '../dispatch/dispatch'
import { printResult } from '../output/command-result-output'
import { RuntimeClientError } from '../runtime/connection/types'
import { callBots } from './bot'
import { pelagoCliBotCaller } from './pelago-governance'
import { formatLocalTime } from '../output/local-time'

export const PELAGO_PIPELINE_V018_HANDLERS: Record<string, CommandHandler> = {
  'bot pipeline compare': async ({ flags, client, json }) => {
    const pipelineId = getOptionalStringFlag(flags, 'pipeline-id')?.trim()
    const runsRaw = getOptionalStringFlag(flags, 'runs')?.trim()
    const tier = getOptionalStringFlag(flags, 'tier')?.trim()
    const modelSpec = getOptionalStringFlag(flags, 'model')?.trim()
    const stepId = getOptionalStringFlag(flags, 'step')?.trim()
    if (!pipelineId || !runsRaw || (!tier && !modelSpec)) {
      throw new RuntimeClientError(
        'invalid_argument',
        'Required: <pipeline-id> --runs <id1,id2> (--tier <tier> | --model <provider@model>).'
      )
    }
    const baselineRunIds = runsRaw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
    const res = await callBots<{ report: PelagoPipelineEvalReport }>(
      client,
      'pelago.pipelines.eval.compare',
      {
        pipelineId,
        baselineRunIds,
        overrides: [
          {
            targetKind: stepId ? 'step' : 'all',
            ...(stepId ? { targetId: stepId } : {}),
            ...(tier ? { tier } : {}),
            ...(modelSpec ? { modelSpec } : {})
          }
        ],
        ...pelagoCliBotCaller()
      }
    )
    printResult(
      res,
      json,
      ({ report }) =>
        `Started eval ${report.evalId} (${report.cases.length} baseline run(s) queued in dry-run sandbox)`
    )
  },

  'bot pipeline schedule': async ({ flags, client, json }) => {
    const pipelineId = getOptionalStringFlag(flags, 'pipeline-id')?.trim()
    if (!pipelineId) {
      throw new RuntimeClientError('invalid_argument', 'Missing <pipeline-id>.')
    }
    const turnOff = getBooleanFlag(flags, 'off')
    const cron = getOptionalStringFlag(flags, 'cron')?.trim()
    const timezone = getOptionalStringFlag(flags, 'tz')?.trim()
    const reason = getOptionalStringFlag(flags, 'reason')?.trim()
    if (turnOff && cron) {
      throw new RuntimeClientError('invalid_argument', 'Pass either --cron or --off, not both.')
    }
    if (!turnOff && !cron) {
      throw new RuntimeClientError(
        'invalid_argument',
        'Specify --cron "<expr|@daily|@weekdays|@hourly>" or --off.'
      )
    }
    const schedule = turnOff
      ? null
      : {
          enabled: true,
          cron: cron!,
          ...(timezone ? { timezone } : {}),
          skipIfRunning: true
        }
    const res = await callBots<{
      pipeline: PelagoPipelineDefinition | null
      nextRunAt: number | null
      proposed: boolean
    }>(client, 'pelago.pipelines.schedule.set', {
      pipelineId,
      schedule,
      ...(reason ? { reason } : {}),
      ...pelagoCliBotCaller()
    })
    printResult(res, json, ({ pipeline, nextRunAt, proposed }) => {
      if (proposed) {
        return 'Handed in as a plan. The new time waits for the owner; until then nothing changes.'
      }
      if (turnOff) {
        return `Cleared schedule for pipeline ${pipeline?.pipelineId ?? pipelineId}.`
      }
      const nextStr = nextRunAt ? ` (next run: ${formatLocalTime(nextRunAt)})` : ''
      return `Scheduled pipeline ${pipeline?.pipelineId ?? pipelineId} [${cron}]${nextStr}`
    })
  },

  'bot pipeline eval-apply': async ({ flags, client, json }) => {
    const evalId = getOptionalStringFlag(flags, 'eval-id')?.trim()
    if (!evalId) {
      throw new RuntimeClientError('invalid_argument', 'Missing <eval-id>.')
    }
    const stepsRaw = getOptionalStringFlag(flags, 'steps')?.trim()
    const reason = getOptionalStringFlag(flags, 'reason')?.trim()
    const stepIds = stepsRaw
      ? stepsRaw
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
      : undefined
    const res = await callBots<{
      pipeline: PelagoPipelineDefinition
      updatedStepIds: string[]
    }>(client, 'pelago.pipelines.eval.apply', {
      evalId,
      ...(stepIds && stepIds.length > 0 ? { stepIds } : {}),
      ...(reason ? { reason } : {}),
      ...pelagoCliBotCaller()
    })
    printResult(
      res,
      json,
      ({ pipeline, updatedStepIds }) =>
        `Applied eval ${evalId} to ${pipeline.pipelineId} v${pipeline.version} (${updatedStepIds.length} step(s) updated)`
    )
  }
}

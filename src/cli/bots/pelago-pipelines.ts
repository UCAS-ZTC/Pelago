// CLI handlers for `bot pipeline` (list, show, upsert, remove, run, runs, status, pause, resume, cancel, compare).
import { readFile } from 'node:fs/promises'
import type {
  PelagoPipelineDefinition,
  PelagoPipelineEvalReport,
  PelagoPipelineRun,
  PelagoPipelineStepExecution,
  PelagoPipelineTrajectoryEvent
} from '../../shared/ztc-bots/pelago-pipeline-contract'
import { readStdin } from '../arguments/flag-or-stdin-payload'
import { getBooleanFlag, getOptionalStringFlag } from '../arguments/flags'
import type { CommandHandler } from '../dispatch/dispatch'
import { printResult } from '../output/command-result-output'
import { RuntimeClientError } from '../runtime/connection/types'
import { callBots } from './bot'
import { pelagoCliBotCaller } from './pelago-governance'

async function readJsonFromPathOrStdin(
  filePath: string,
  label: string
): Promise<Record<string, unknown>> {
  const raw =
    filePath === '-'
      ? await readStdin(label)
      : await readFile(filePath, 'utf8').catch((err) => {
          throw new RuntimeClientError(
            'invalid_argument',
            `Could not read ${label} "${filePath}": ${err instanceof Error ? err.message : String(err)}`
          )
        })
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch (err) {
    throw new RuntimeClientError(
      'invalid_argument',
      `Invalid ${label} JSON: ${err instanceof Error ? err.message : String(err)}`
    )
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new RuntimeClientError('invalid_argument', `${label} JSON must be an object.`)
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: verified plain JSON object.
  return parsed as Record<string, unknown>
}

function formatRunLine(run: PelagoPipelineRun): string {
  const cost = `$${run.totalCostUsd.toFixed(4)}`
  return `${run.runId} [${run.status}] ${run.pipelineName} v${run.pipelineVersion} · ${cost}${run.dryRunSinks ? ' (dry-run)' : ''}`
}

export const PELAGO_PIPELINE_HANDLERS: Record<string, CommandHandler> = {
  'bot pipeline list': async ({ flags, client, json }) => {
    const res = await callBots<{ pipelines: PelagoPipelineDefinition[] }>(
      client,
      'pelago.pipelines.list',
      { enabledOnly: getBooleanFlag(flags, 'enabled'), ...pelagoCliBotCaller() }
    )
    printResult(res, json, ({ pipelines }) =>
      pipelines.length === 0
        ? 'No SOP pipelines configured.'
        : pipelines
            .map((p) => `${p.pipelineId} [${p.enabled ? 'on' : 'off'}] v${p.version} — ${p.name}`)
            .join('\n')
    )
  },

  'bot pipeline show': async ({ flags, client, json }) => {
    const pipelineId = getOptionalStringFlag(flags, 'pipeline-id')?.trim()
    if (!pipelineId) {
      throw new RuntimeClientError('invalid_argument', 'Missing <pipeline-id>.')
    }
    const res = await callBots<{ pipeline: PelagoPipelineDefinition | null }>(
      client,
      'pelago.pipelines.get',
      { pipelineId, ...pelagoCliBotCaller() }
    )
    printResult(res, json, ({ pipeline }) =>
      pipeline ? JSON.stringify(pipeline, null, 2) : `Pipeline not found: ${pipelineId}`
    )
  },

  'bot pipeline upsert': async ({ flags, client, json }) => {
    const filePath = getOptionalStringFlag(flags, 'file')?.trim()
    if (!filePath) {
      throw new RuntimeClientError('invalid_argument', 'Missing --file <path|->.')
    }
    const body = await readJsonFromPathOrStdin(filePath, 'pipeline')
    const reason = getOptionalStringFlag(flags, 'reason')?.trim()
    const res = await callBots<{ pipeline: PelagoPipelineDefinition | null; proposed: boolean }>(
      client,
      'pelago.pipelines.upsert',
      { ...body, ...(reason ? { reason } : {}), ...pelagoCliBotCaller() }
    )
    printResult(res, json, ({ pipeline, proposed }) =>
      proposed
        ? 'Pipeline upsert queued as a governance proposal for owner approval.'
        : pipeline
          ? `Saved pipeline ${pipeline.pipelineId} v${pipeline.version} (${pipeline.name})`
          : 'Pipeline updated.'
    )
  },

  'bot pipeline remove': async ({ flags, client, json }) => {
    const pipelineId = getOptionalStringFlag(flags, 'pipeline-id')?.trim()
    if (!pipelineId) {
      throw new RuntimeClientError('invalid_argument', 'Missing <pipeline-id>.')
    }
    const reason = getOptionalStringFlag(flags, 'reason')?.trim()
    const res = await callBots<{ removed: boolean; proposed: boolean }>(
      client,
      'pelago.pipelines.delete',
      { pipelineId, ...(reason ? { reason } : {}), ...pelagoCliBotCaller() }
    )
    printResult(res, json, ({ removed, proposed }) =>
      proposed
        ? 'Pipeline removal queued for owner approval.'
        : removed
          ? `Removed pipeline ${pipelineId}`
          : `Pipeline not found: ${pipelineId}`
    )
  },

  'bot pipeline run': async ({ flags, client, json }) => {
    const pipelineId = getOptionalStringFlag(flags, 'pipeline-id')?.trim()
    if (!pipelineId) {
      throw new RuntimeClientError('invalid_argument', 'Missing <pipeline-id>.')
    }
    const inputFile = getOptionalStringFlag(flags, 'input-file')?.trim()
    const inputRaw = getOptionalStringFlag(flags, 'input')?.trim()
    let input: Record<string, unknown> | undefined
    if (inputFile) {
      input = await readJsonFromPathOrStdin(inputFile, 'input')
    } else if (inputRaw) {
      const parsed: unknown = JSON.parse(inputRaw)
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new RuntimeClientError('invalid_argument', '--input must be a JSON object.')
      }
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: verified plain JSON object.
      input = parsed as Record<string, unknown>
    }
    const worktreeId = getOptionalStringFlag(flags, 'worktree')?.trim()
    let finalRes = await callBots<{ run: PelagoPipelineRun }>(client, 'pelago.pipelines.run', {
      pipelineId,
      ...(input ? { input } : {}),
      ...(worktreeId ? { worktreeId } : {}),
      dryRunSinks: getBooleanFlag(flags, 'dry-run-sinks'),
      ...pelagoCliBotCaller()
    })
    if (getBooleanFlag(flags, 'wait')) {
      const deadline = Date.now() + 10 * 60_000
      let current = finalRes.result.run
      while (
        (current.status === 'submitted' || current.status === 'working') &&
        Date.now() < deadline
      ) {
        await new Promise((r) => setTimeout(r, 750))
        const poll = await callBots<{ run: PelagoPipelineRun | null }>(
          client,
          'pelago.pipelines.runs.get',
          { runId: current.runId, includeTrajectory: false, ...pelagoCliBotCaller() }
        )
        if (!poll.result.run) {
          break
        }
        current = poll.result.run
        finalRes = { ...poll, result: { run: current } }
      }
    }
    printResult(finalRes, json, ({ run }) => formatRunLine(run))
  },

  'bot pipeline runs': async ({ flags, client, json }) => {
    const pipelineId = getOptionalStringFlag(flags, 'pipeline')?.trim()
    const status = getOptionalStringFlag(flags, 'status')?.trim()
    const limitRaw = getOptionalStringFlag(flags, 'limit')?.trim()
    const limit = limitRaw ? Number(limitRaw) : undefined
    const res = await callBots<{ runs: PelagoPipelineRun[] }>(
      client,
      'pelago.pipelines.runs.list',
      {
        ...(pipelineId ? { pipelineId } : {}),
        ...(status ? { status } : {}),
        ...(limit && Number.isInteger(limit) ? { limit } : {}),
        ...pelagoCliBotCaller()
      }
    )
    printResult(res, json, ({ runs }) =>
      runs.length === 0 ? 'No pipeline runs yet.' : runs.map(formatRunLine).join('\n')
    )
  },

  'bot pipeline status': async ({ flags, client, json }) => {
    const runId = getOptionalStringFlag(flags, 'run-id')?.trim()
    if (!runId) {
      throw new RuntimeClientError('invalid_argument', 'Missing <run-id>.')
    }
    const includeTrajectory = getBooleanFlag(flags, 'trajectory')
    const res = await callBots<{
      run: PelagoPipelineRun | null
      steps: PelagoPipelineStepExecution[]
      trajectory: PelagoPipelineTrajectoryEvent[]
    }>(client, 'pelago.pipelines.runs.get', { runId, includeTrajectory, ...pelagoCliBotCaller() })
    printResult(res, json, ({ run, steps, trajectory }) => {
      if (!run) {
        return `Run not found: ${runId}`
      }
      const lines = [formatRunLine(run)]
      for (const s of steps) {
        lines.push(
          `  [${s.status}] ${s.nodeTitle} (iter ${s.iteration}) · ${s.modelUsed ?? s.executionMode}`
        )
      }
      if (includeTrajectory && trajectory.length > 0) {
        lines.push('--- Trajectory ---')
        for (const ev of trajectory) {
          lines.push(`  #${ev.seq} [${ev.kind}] ${ev.summary}`)
        }
      }
      return lines.join('\n')
    })
  },

  'bot pipeline pause': async ({ flags, client, json }) => {
    const runId = getOptionalStringFlag(flags, 'run-id')?.trim()
    if (!runId) {
      throw new RuntimeClientError('invalid_argument', 'Missing <run-id>.')
    }
    const res = await callBots<{ run: PelagoPipelineRun | null }>(
      client,
      'pelago.pipelines.runs.pause',
      { runId, interrupt: getBooleanFlag(flags, 'interrupt'), ...pelagoCliBotCaller() }
    )
    printResult(res, json, ({ run }) => (run ? formatRunLine(run) : `Run not found: ${runId}`))
  },

  'bot pipeline resume': async ({ flags, client, json }) => {
    const runId = getOptionalStringFlag(flags, 'run-id')?.trim()
    if (!runId) {
      throw new RuntimeClientError('invalid_argument', 'Missing <run-id>.')
    }
    const note = getOptionalStringFlag(flags, 'note')?.trim()
    const res = await callBots<{ run: PelagoPipelineRun | null }>(
      client,
      'pelago.pipelines.runs.resume',
      { runId, ...(note ? { note } : {}), ...pelagoCliBotCaller() }
    )
    printResult(res, json, ({ run }) => (run ? formatRunLine(run) : `Run not found: ${runId}`))
  },

  'bot pipeline cancel': async ({ flags, client, json }) => {
    const runId = getOptionalStringFlag(flags, 'run-id')?.trim()
    if (!runId) {
      throw new RuntimeClientError('invalid_argument', 'Missing <run-id>.')
    }
    const reason = getOptionalStringFlag(flags, 'reason')?.trim()
    const res = await callBots<{ run: PelagoPipelineRun | null }>(
      client,
      'pelago.pipelines.runs.cancel',
      { runId, ...(reason ? { reason } : {}), ...pelagoCliBotCaller() }
    )
    printResult(res, json, ({ run }) => (run ? formatRunLine(run) : `Run not found: ${runId}`))
  },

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
  }
}

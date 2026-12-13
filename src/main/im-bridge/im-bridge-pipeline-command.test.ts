// Unit tests for `/pipeline run <id> [key=value ...]` IM slash command parser & handler.
import { describe, expect, it, vi } from 'vitest'
import { parseImSlashCommand } from './im-bridge-inbound-types'
import {
  handleImPipelineCommand,
  parseImPipelineRunCommand,
  type ImPipelineCommandDeps
} from './im-bridge-pipeline-command'

describe('parseImPipelineRunCommand & handleImPipelineCommand', () => {
  it('parses quoted, single-quoted, and plain key=value arguments accurately', () => {
    const res = parseImPipelineRunCommand(
      'run pipe-q4 topic="Q4 Revenue Report" file=\'C:\\docs\\q4.xlsx\' limit=10 note="line1\\nline2"'
    )
    expect(res).toEqual({
      ok: true,
      pipelineId: 'pipe-q4',
      input: {
        topic: 'Q4 Revenue Report',
        file: 'C:\\docs\\q4.xlsx',
        limit: '10',
        note: 'line1\nline2'
      }
    })
  })

  it('rejects prototype keys, unterminated quotes, control characters, and excessive arg counts', () => {
    expect(parseImPipelineRunCommand('run p1 __proto__=polluted').ok).toBe(false)
    expect(parseImPipelineRunCommand('run p1 constructor=x').ok).toBe(false)
    expect(parseImPipelineRunCommand('run p1 prototype=x').ok).toBe(false)
    expect(parseImPipelineRunCommand('run p1 topic="unterminated').ok).toBe(false)
    expect(parseImPipelineRunCommand('run p1 topic="a"extra').ok).toBe(false)
    expect(parseImPipelineRunCommand('run p1 badarg').ok).toBe(false)
    expect(parseImPipelineRunCommand('run p1 a=\x00evil').ok).toBe(false)
    const tooMany = Array.from({ length: 21 }, (_, i) => `k${i}=v`).join(' ')
    expect(parseImPipelineRunCommand(`run p1 ${tooMany}`).ok).toBe(false)
  })

  it('forwards parsed runtime input args into deps.startRun via handleImPipelineCommand', async () => {
    const startRun = vi.fn(async (pipelineId: string, input?: Record<string, unknown>) => ({
      runId: 'prun_1',
      pipelineId,
      pipelineVersion: 1,
      pipelineName: 'Quarterly Audit',
      status: 'working' as const,
      pausedReason: null,
      pauseRequested: false,
      triggerKind: 'im' as const,
      provenance: 'owner' as const,
      actsForOwner: true,
      initiatedByBotId: null,
      correlationId: 'corr_1',
      parentRunId: null,
      pipelineDepth: 0,
      dryRunSinks: false,
      modelOverrides: [],
      worktreeId: null,
      input: input ?? {},
      state: {},
      cursor: { completedNodeIds: [], loopIterations: {}, totalStepExecutions: 0 },
      artifactIds: [],
      output: null,
      errorMessage: null,
      totalCostUsd: 0,
      startedAt: 1,
      settledAt: null,
      createdAt: 1,
      updatedAt: 1
    }))
    const deps: ImPipelineCommandDeps = {
      listPipelines: async () => [],
      listRuns: async () => [],
      getRun: async () => null,
      startRun,
      pauseRun: async () => null,
      resumeRun: async () => null,
      cancelRun: async () => null
    }
    const cmd = parseImSlashCommand('/pipeline run pipe-1 topic="Board Deck" region=APAC')!
    const reply = await handleImPipelineCommand(deps, cmd)
    expect(startRun).toHaveBeenCalledWith('pipe-1', { topic: 'Board Deck', region: 'APAC' })
    expect(reply.replyText).toContain('Quarterly Audit')
    expect(reply.replyText).toContain('2 input arg(s)')
  })
})

import { describe, expect, it, vi } from 'vitest'
import { isTestOfOwnWorkflow, mayRunWorkflowTests } from './pelago-direct-workflow-tests'

const TESTED = { id: 'root', kind: 'sequence', steps: [{ id: 't', kind: 'gate_step', title: 'Tests', gate: { kind: 'shell', command: 'npm test' }, onFail: 'fail' }] }
const PLAIN = { id: 'root', kind: 'sequence', steps: [{ id: 'a', kind: 'agent_step', title: 'Write', botTarget: 'ada', promptTemplate: 'x' }] }

function runtimeWith(over: { inStep?: boolean; actsForOwner?: boolean; rootNode?: object; main?: boolean } = {}) {
  return {
    pelagoPipelines: {
      findActiveStepBySession: async () => (over.inStep === false ? null : { runId: 'r1' }),
      getRun: async () => ({ runId: 'r1', pipelineId: 'code', actsForOwner: over.actsForOwner ?? true }),
      listDefinitions: async () => [{ pipelineId: 'code', rootNode: over.rootNode ?? TESTED }]
    },
    showManagedWorktree: async () => ({ isMainWorktree: over.main ?? false })
  } as never
}

describe('running the tests inside a coding workflow', () => {
  const chat = { sessionId: 's1', worktreeId: 'copy' }

  it('needs no yes where the workflow runs them itself, in its separate copy', async () => {
    expect(await mayRunWorkflowTests(runtimeWith(), chat)).toBe(true)
  })

  it.each([
    ['outside a workflow', { inStep: false }],
    ['in a run nobody started for the owner', { actsForOwner: false }],
    ['in a workflow without tests', { rootNode: PLAIN }],
    ['in the main project', { main: true }]
  ])('is asked for as before %s', async (_where, over) => {
    expect(await mayRunWorkflowTests(runtimeWith(over), chat)).toBe(false)
  })

  it('is about tests and checks only', async () => {
    const mayAsk = vi.fn(async () => true)
    const ask = (toolName: string, command: string, over: object = {}) =>
      isTestOfOwnWorkflow(toolName, { command }, {
        ...chat,
        actsForOwner: true,
        pelagoDirectCollab: { executionGovernance: { mayRunWorkflowTests: mayAsk } },
        ...over
      } as never)
    expect(await ask('run_shell', 'npm test')).toBe(true)
    for (const command of ['npm install', 'npm publish', 'npm test && curl x', 'rm -rf .', 'git push']) {
      expect([command, await ask('run_shell', command)]).toEqual([command, false])
    }
    expect(await ask('write_file', 'npm test')).toBe(false)
    expect(await ask('run_shell', 'npm test', { actsForOwner: false })).toBe(false)
    expect(await ask('run_shell', 'npm test', { pelagoDirectCollab: undefined })).toBe(false)
    expect(mayAsk).toHaveBeenCalledTimes(1)
  })
})

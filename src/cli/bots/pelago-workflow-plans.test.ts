// The commands an employee on an outside program has for workflow plans.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { WORKFLOW_PLAN_EXAMPLE } from '../../shared/ztc-bots/pelago-workflow-examples'
import { PELAGO_PIPELINE_COMMAND_SPECS } from '../specs/pelago-pipelines'
import { PELAGO_PIPELINE_HANDLERS } from './pelago-pipelines'

const run = async (command: string, flags: Record<string, string | boolean>, result: object = {}) => {
  const said: string[] = []
  const log = vi.spyOn(console, 'log').mockImplementation((line: string) => void said.push(line))
  const call = vi.fn().mockResolvedValue({ result })
  try {
    await PELAGO_PIPELINE_HANDLERS[command]!({ flags: new Map(Object.entries(flags)), client: { call }, json: false } as never)
  } finally {
    log.mockRestore()
  }
  return { said: said.join('\n'), call }
}
const dirs: string[] = []
afterEach(() => dirs.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true })))

describe('pelago bot pipeline create', () => {
  it('prints a whole plan as an example without asking the host', async () => {
    const { said, call } = await run('bot pipeline create', { example: true })
    expect(JSON.parse(said)).toEqual(WORKFLOW_PLAN_EXAMPLE)
    expect(call).not.toHaveBeenCalled()
  })

  it('hands the file to the host as it is, a byte order mark aside, and prints what the host says', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pelago-plan-'))
    dirs.push(dir)
    const file = join(dir, 'plan.json')
    writeFileSync(file, `\ufeff${JSON.stringify(WORKFLOW_PLAN_EXAMPLE)}`)
    const { said, call } = await run('bot pipeline create', { file }, { draft: null, text: 'waits for the owner' })
    expect(call).toHaveBeenCalledWith('pelago.pipelines.drafts.create', expect.objectContaining({ plan: WORKFLOW_PLAN_EXAMPLE }))
    expect(said).toBe('waits for the owner')
  })

  it.each([['confirm', 'confirm'], ['try', 'trial'], ['discard', 'discard']])('passes "%s" on for one revision only', async (command, method) => {
    await expect(run(`bot pipeline ${command}`, { 'pipeline-id': 'pipe_1' })).rejects.toThrow(/--revision/)
    const { call } = await run(`bot pipeline ${command}`, { 'pipeline-id': 'pipe_1', revision: '2' }, { pipeline: { name: 'A' }, runId: 'r' })
    expect(call).toHaveBeenCalledWith(`pelago.pipelines.drafts.${method}`, expect.objectContaining({ pipelineId: 'pipe_1', revision: 2 }))
  })

  it('has a handler and a help entry for each command', () => {
    for (const { path } of PELAGO_PIPELINE_COMMAND_SPECS) {
      expect(PELAGO_PIPELINE_HANDLERS[path.join(' ')], path.join(' ')).toBeDefined()
    }
    const upsert = PELAGO_PIPELINE_COMMAND_SPECS.find(({ path }) => path[2] === 'upsert')
    expect(JSON.stringify(upsert?.notes)).toContain('promptTemplate')
  })
})

// An employee looks at a real command it left running, and ends it.
import { afterEach, describe, expect, it } from 'vitest'
import { runProcess } from '@orca/process-host'
import { eventually } from '../bots/bot-finished-job-chats.test-fixture'
import { backgroundCommandsOf, forgetBackgroundCommands } from '../pelago-tools/background/background-commands'
import { followDirectBackgroundJobs } from './pelago-direct-background-follow'
import { lookAtBackgroundCommand } from './pelago-direct-background-look'
import { PelagoDirectBackgroundJobRegistry } from './pelago-direct-background-promotion'
import { newCommandLife, watchedLaunch } from './pelago-direct-command-life'

const secret = ['top', 'secret', 'value'].join('-')
let jobs: PelagoDirectBackgroundJobRegistry
afterEach(async () => {
  jobs.disposeAll()
  await jobs.awaitSettled()
  forgetBackgroundCommands()
})

async function leave(script: string): Promise<string> {
  jobs = new PelagoDirectBackgroundJobRegistry('chat')
  followDirectBackgroundJobs(jobs)
  const life = newCommandLife()
  const outcome = await jobs.runPromotable({
    toolName: 'run_shell', callId: 'c', label: 'run_shell(node x.js)', secrets: [secret], life,
    foregroundSignal: new AbortController().signal, promoteWhen: Promise.resolve(),
    execute: async (signal) => {
      const { stdout, code } = await runProcess({
        program: process.execPath, args: ['-e', script], timeoutMs: null, terminationBarrier: true,
        detached: process.platform !== 'win32', signal, ...watchedLaunch(life)
      })
      return { text: stdout, isError: code !== 0 }
    }
  })
  return outcome.promoted ? outcome.job.jobId : ''
}
const look = (command: string) => lookAtBackgroundCommand({ backgroundJobs: jobs, secrets: [secret] }, 'run_shell', command)

describe('a command left in the background', () => {
  it('shows what it wrote until now, without secrets, and ends when it is told to', async () => {
    const id = await leave(`console.log('line 1 ${secret}'); setInterval(() => {}, 1000)`)
    await eventually(async () => expect((await look(`background look ${id}`))?.text).toContain('line 1'))
    expect((await look(`background look ${id}`))?.text).not.toContain(secret)
    expect((await look('background look'))?.text).toContain(id)
    expect(backgroundCommandsOf('chat')).toHaveLength(1)

    const ended = await look(`background end ${id}`)
    expect(ended).toMatchObject({ isError: false })
    expect(ended?.text).toContain('It has ended')
    expect(ended?.text).toContain('line 1')
    // Read in this turn: neither a message nor a later turn brings it again.
    expect(backgroundCommandsOf('chat')).toEqual([])
    expect(jobs.drainCompletedForModelContext()).toEqual([])
  })

  it('is not mixed up with other commands or other ids', async () => {
    await leave('setInterval(() => {}, 1000)')
    expect(await look('echo background look')).toBeNull()
    expect(await lookAtBackgroundCommand({ backgroundJobs: jobs, secrets: [] }, 'read_file', 'background look')).toBeNull()
    expect(await look('background end bg_other')).toMatchObject({ isError: true })
    expect(backgroundCommandsOf('chat')).toHaveLength(1)
  })
})

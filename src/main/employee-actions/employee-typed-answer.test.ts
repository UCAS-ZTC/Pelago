// The owner's typed answer to a list in the chat, on every engine: nobody is asked again, file by file or in one
// command, and a file that was not let go is still asked about.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { readAsQuestion } from '../bots/pelago-org/pelago-owner-said-so-chat-question'
import { CODEX_COMMAND_APPROVAL_METHOD } from '../codex/structured/prompts/codex-prompt-registry'
import { createEngineBench, type EngineBench } from './employee-engines.test-fixture'

let bench: EngineBench
let shared: string
const NAMES = ['plan-a.txt', 'plan-b.txt', 'plan-c.txt']
beforeAll(async () => {
  bench = await createEngineBench()
  shared = join(bench.root, '.orca', 'bots', '_shared', 'deliverables')
  mkdirSync(shared, { recursive: true })
  NAMES.forEach((name) => writeFileSync(join(shared, name), 'bobs'))
  bench.setWritableAllowedDirs([shared])
})
afterAll(() => bench.dispose())
beforeEach(() => {
  bench.sheets.length = 0
  bench.setApprove(false)
})

const QUESTION = `Nothing is changed yet:\n\n${NAMES.map((name, at) => `${at + 1}. **${name}**: a draft`).join('\n')}\n\nWhich of them do you want to keep?`
const say = (text: string): void =>
  bench.setOwnerWords([{ messageId: 'm', sessionId: 'chat-1', text, questionContext: readAsQuestion(QUESTION)! }])

const ENGINES = {
  'Pelago Direct': (command: string) => bench.askDirect('run_shell', { command }),
  Antigravity: (command: string) =>
    bench.askAcp({ kind: 'execute', title: command, rawInput: { CommandLine: command, WaitMsBeforeAsync: 10_000 } }),
  Codex: (command: string) =>
    bench.askCodex(
      { type: 'commandExecution', command, cwd: bench.home },
      { method: CODEX_COMMAND_APPROVAL_METHOD, params: { command, cwd: bench.home } }
    )
}
const remove = (...files: string[]): string => `rm ${files.map((name) => `"${join(shared, name)}"`).join(' ')}`

describe.each(Object.entries(ENGINES))('on %s', (_engine, ask) => {
  it('one answer covers every file it lets go', async () => {
    say('Keep the second one, delete the others.')
    for (const command of [remove(NAMES[0]!), remove(NAMES[2]!), remove(NAMES[0]!, NAMES[2]!)]) {
      expect([command, await ask(command)]).toEqual([command, 'runs'])
    }
    expect(bench.sheets).toEqual([])
    expect(await ask(remove(NAMES[1]!))).toBe('refused')
    expect(bench.sheets).toHaveLength(1)
  })

  it.each(['the ones before', 'maybe keep the second one', 'yes', 'keep the second one, and the third as well', 'do not delete the first one', 'keep the fifth one, delete the others'])(
    'asks after: %s',
    async (text) => {
      say(text)
      // The same words again and again would be stopped as going in circles.
      expect(await ask(`${remove(NAMES[0]!, NAMES[2]!)}; echo ${text.length}`)).toBe('refused')
      expect(bench.sheets).toHaveLength(1)
    }
  )
})

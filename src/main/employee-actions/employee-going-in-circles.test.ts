// A model that cannot find something out may ask for the same thing until somebody stops it. On every engine the
// eighth look in a row at no more than two things is turned down with the way out.
import { afterEach, beforeEach, expect, it } from 'vitest'
import { noteSessionTurn } from '../pelago-direct/pelago-direct-turn-external-reads'
import { isOneRepeatTooMany } from '../pelago-direct/pelago-direct-repeat-guard'
import { createEngineBench, type EngineBench } from './employee-engines.test-fixture'

const shell = (command: string) => isOneRepeatTooMany('chat', 'run_shell', { command })
const times = (count: number, step: (index: number) => boolean) =>
  Array.from({ length: count }, (_, index) => step(index)).filter(Boolean).length

beforeEach(() => {
  noteSessionTurn('chat', `turn-${Math.random()}`)
  isOneRepeatTooMany('chat', 'write_file', {})
})

it('stops a circle of one or two looks, and keeps it stopped', () => {
  expect(times(7, () => shell('pelago bot doc check --file a.docx'))).toBe(0)
  expect(shell('pelago bot doc check --file a.docx')).toBe(true)
  isOneRepeatTooMany('chat', 'write_file', {})
  expect(times(10, (n) => shell(n % 2 ? 'pelago bot doc read --file a.docx' : 'pelago bot doc check --file a.docx'))).toBe(3)
})

it.each<[string, (index: number) => boolean]>([
  ['different files', (n) => isOneRepeatTooMany('chat', 'read_file', { path: `${n}.md` })],
  ['three things in turn', (n) => shell(`cat ${n % 3}.md`)],
  ['a test after every change', (n) => (n % 2 ? shell('npm test') : isOneRepeatTooMany('chat', 'edit_file', { path: 'a.ts' }))],
  ['waiting for a run', () => shell('pelago bot pipeline status run-1')],
  ['a look after every wait', (n) => shell(n % 2 ? 'cat build.log' : 'Start-Sleep -Seconds 20')],
  ['scrolling a page', () => isOneRepeatTooMany('chat', 'browser_scroll', { direction: 'down' })]
])('lets through %s', (_name, step) => {
  expect(times(20, step)).toBe(0)
})

it('counts each turn and each chat for itself', () => {
  expect(times(7, () => shell('cat a.md'))).toBe(0)
  expect(isOneRepeatTooMany('other', 'run_shell', { command: 'cat a.md' })).toBe(false)
  noteSessionTurn('chat', 'turn-next')
  expect(times(7, () => shell('cat a.md'))).toBe(0)
})

let bench: EngineBench | null = null
afterEach(async () => {
  await bench?.dispose()
  bench = null
})

it('is the same on every engine', async () => {
  bench = await createEngineBench()
  const command = 'pelago bot doc read --file notes.md'
  const antigravity: string[] = []
  const codex: string[] = []
  for (let i = 0; i < 9; i += 1) {
    antigravity.push(
      await bench.askAcp({ kind: 'execute', title: command, rawInput: { CommandLine: command } })
    )
  }
  await bench.askAcp({ kind: 'edit', name: 'edit_file', rawInput: { Path: `${bench.home}/draft.md`, Target: 'a', Replacement: 'b' } })
  for (let i = 0; i < 9; i += 1) {
    codex.push(
      await bench.askCodex(
        { type: 'commandExecution', status: 'inProgress' },
        { method: 'item/commandExecution/requestApproval', params: { command, cwd: bench.home } }
      )
    )
  }
  const expected = [...Array(7).fill('runs'), 'refused', 'refused']
  expect({ antigravity, codex }).toEqual({ antigravity: expected, codex: expected })
})

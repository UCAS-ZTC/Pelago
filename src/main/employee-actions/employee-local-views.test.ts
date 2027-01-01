// Pelago's own commands that show what this computer does right now ask nobody; those beside them that change
// something, reach another computer or show what is private ask as before.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { CODEX_COMMAND_APPROVAL_METHOD } from '../codex/structured/prompts/codex-prompt-registry'
import { createEngineBench, type EngineBench } from './employee-engines.test-fixture'

let bench: EngineBench
beforeAll(async () => {
  bench = await createEngineBench()
})
afterAll(() => bench.dispose())
beforeEach(() => {
  bench.sheets.length = 0
  bench.setApprove(false)
})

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

describe.each(Object.entries(ENGINES))('on %s', (_engine, ask) => {
  it.each([
    'pelago ports', 'pelago ports --all', 'pelago ports --all --json', 'pelago ports --worktree branch:x', 'pelago diagnostics memory',
    'pelago terminal-daemon status', 'pelago serve service status', 'pelago environment list', 'pelago workspace cleanup preview',
    'pelago workspace cleanup report', 'pelago orchestration run-list', 'pelago orchestration run-show --id r1', 'pelago orchestration gate-list'
  ])('is free: %s', async (command) => {
    expect(await ask(command)).toBe('runs')
    expect(bench.sheets).toEqual([])
  })

  it.each([
    'pelago ports --environment box', 'pelago ports --pairing-code x', 'pelago ports; rm -rf ../bob', 'pelago ports > /tmp/p.txt', 'pelago ports $(reboot)',
    'pelago ports && pelago terminal-daemon restart --yes', 'pelago terminal-daemon restart --yes', 'pelago serve service install', 'pelago serve service uninstall',
    'pelago serve', 'pelago environment show --environment box', 'pelago environment rm --environment box', 'pelago environment stop --environment box',
    'pelago environment status --environment box', 'pelago workspace cleanup run', 'pelago orchestration run-create --title x', 'pelago orchestration reset --all',
    'pelago orchestration gate-resolve --id g --resolution yes', 'pelago orchestration request-show --request r --on box', 'pelago orchestration worker-stop --dispatch d',
    'pelago account list', 'pelago browser tabs', 'pelago clipboard read', 'pelago gmail search x', 'pelago terminal read --terminal t', 'pelago artifacts share a.md'
  ])('is not: %s', async (command) => {
    expect(await ask(command)).not.toBe('runs')
  })
})

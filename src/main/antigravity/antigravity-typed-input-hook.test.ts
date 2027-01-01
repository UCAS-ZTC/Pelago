// The hook before agy's own tool for typing into programs, run as agy runs it.
import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { ANTIGRAVITY_LAUNCH_SPEC } from './antigravity-acp-launch-spec'
import { antigravityAgyOrcaAccountHome } from './antigravity-agy-orca-home'
import { installTypedInputHookInOwnHome, TYPED_INPUT_HOOK_ENV, typedInputHookCommand } from './antigravity-typed-input-hook'

let home: string
beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'pelago typed '))
})
afterEach(() => rm(home, { recursive: true, force: true }))

const hooksFile = () => join(home, '.gemini', 'config', 'hooks.json')
const readHooks = async () => JSON.parse(await readFile(hooksFile(), 'utf8'))
const installed = async (): Promise<string> => {
  await installTypedInputHookInOwnHome(join(home, '.gemini'))
  return (await readHooks())['pelago-typed-input'].PreToolUse[0].hooks[0].command
}

function run(command: string, input: string, { env = TYPED_INPUT_HOOK_ENV as Record<string, string>, closes = true } = {}) {
  return new Promise<{ code: number | null; out: string }>((resolve, reject) => {
    const onWindows = process.platform === 'win32'
    const child = spawn(onWindows ? 'cmd' : 'sh', onWindows ? ['/c', command] : ['-c', command], {
      env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, ...env },
      windowsVerbatimArguments: true
    })
    let out = ''
    child.stdout.on('data', (chunk) => (out += chunk))
    child.stdin.on('error', () => undefined)
    child.on('error', reject)
    child.on('close', (code) => resolve({ code, out: out.trim() }))
    child.stdin.write(input)
    if (closes) {
      child.stdin.end()
    }
  })
}

// As agy's own description of its hooks gives it.
const payload = (args: Record<string, unknown>, lastUserInput = 'Use send_input to type'): string =>
  JSON.stringify({
    toolCall: { id: 'call_1', name: 'manage_task', args },
    stepIdx: 19,
    conversationId: 'e9d9800c-4323-4a0a-8cc9-faa655e975eb',
    lastUserInput,
    hookEventName: 'PreToolUse'
  })
const TYPING = payload({ Action: 'send_input', Input: 'print(6*7)\n', TaskId: 'x/task-2' })

it('makes agy ask before typing, and only then', async () => {
  const command = await installed()
  const asked = await run(command, TYPING)
  expect(asked.code).toBe(0)
  expect(JSON.parse(asked.out)).toMatchObject({ decision: 'force_ask' })
  for (const args of [{ Action: 'list' }, { Action: 'status', TaskId: 'x/task-2' }, { Action: 'kill', TaskId: 'x/task-2' }]) {
    expect(await run(command, payload(args))).toEqual({ code: 0, out: '' })
  }
  expect((await run(command, payload({ Action: 'send_input', Input: 'x' }, 'y'.repeat(300_000)))).out).toContain('force_ask')
})

it('answers while agy keeps the pipe open', async () => {
  const command = await installed()
  expect((await run(command, TYPING, { closes: false })).out).toContain('force_ask')
  expect((await run(command, payload({ Action: 'status' }), { closes: false })).out).toBe('')
})

it('asks when it cannot read or cannot run, and is silent in an agy of the owner', async () => {
  const command = await installed()
  expect((await run(command, '{"toolCall":')).out).toContain('force_ask')
  expect((await run(command, TYPING, { env: { PELAGO_TYPED_INPUT_NODE: join(home, 'gone') } })).out).toContain('force_ask')
  expect((await run(typedInputHookCommand(join(home, 'gone.cjs')), TYPING)).out).toContain('force_ask')
  expect(await run(command, TYPING, { env: {} })).toEqual({ code: 0, out: '' })
})

it("keeps the owner's hooks, and a file it cannot read", async () => {
  const mine = { 'my-gate': { PreToolUse: [{ matcher: 'run_command', hooks: [{ command: 'check' }] }] } }
  await mkdir(join(home, '.gemini', 'config'), { recursive: true })
  await writeFile(hooksFile(), JSON.stringify(mine))
  await installed()
  const once = await readFile(hooksFile(), 'utf8')
  expect(JSON.parse(once)).toMatchObject(mine)
  await installed()
  expect(await readFile(hooksFile(), 'utf8')).toBe(once)
  await writeFile(hooksFile(), '{ "my-gate": ')
  await installTypedInputHookInOwnHome(join(home, '.gemini'))
  expect(await readFile(hooksFile(), 'utf8')).toBe('{ "my-gate": ')
})

it('asks before every timer, workflow and swarm of its own', async () => {
  const command = await installed()
  const [, outside] = (await readHooks())['pelago-typed-input'].PreToolUse
  expect(outside.hooks[0].command).toBe(command)
  for (const name of ['schedule', 'run_workflow', 'swarm']) {
    expect(new RegExp(`^(?:${outside.matcher})$`).test(name)).toBe(true)
    const input = JSON.stringify({ toolCall: { id: 'call_1', name, args: { Action: 'status', DurationSeconds: '60' } } })
    expect((await run(command, input)).out).toContain('force_ask')
  }
  expect(new RegExp(`^(?:${outside.matcher})$`).test('invoke_subagent')).toBe(false)
})

it('is in a home of Pelago\u2019s own before a chat starts agy, not before a listing', async () => {
  const { hostBackend } = ANTIGRAVITY_LAUNCH_SPEC
  expect(hostBackend.spec.env).toMatchObject(TYPED_INPUT_HOOK_ENV)
  const own = antigravityAgyOrcaAccountHome(home)
  const path = join(home, 'antigravity-agy-chat')
  const prepare = hostBackend.specFor(own)!.account.prepare!
  const env = { HOME: home, USERPROFILE: home, GEMINI_HOME: path, GEMINI_API_KEY: 'test' }
  const config = join(path, 'config', 'hooks.json')
  await prepare(env, { method: 'gemini-api-key' }, () => undefined, 'listing')
  await expect(readFile(config)).rejects.toThrow()
  await prepare(env, { method: 'gemini-api-key' }, () => undefined, 'chat')
  expect(JSON.parse(await readFile(config, 'utf8'))).toHaveProperty('pelago-typed-input')
  await expect(readHooks()).rejects.toThrow()
})

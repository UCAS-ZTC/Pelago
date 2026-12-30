import { spawn } from 'node:child_process'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { pathToFileURL } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BOT_IMPORT_HANDLERS } from '../bots/bot-import'
import { BOT_ITEM_HANDLERS } from '../bots/bot-items'
import { BOT_REPLY_HANDLERS } from '../bots/bot-reply'
import { PELAGO_ARTIFACT_HANDLERS } from '../bots/pelago-artifacts'
import { PELAGO_PIPELINE_HANDLERS } from '../bots/pelago-pipelines'
import { ZTC_BOT_CARD_HANDLERS } from '../bots/ztc-cards'
import { ZTC_EVENT_HANDLERS } from '../bots/ztc-events'
import type { HandlerContext } from '../dispatch/dispatch'
import { readTextOrFileFlag } from './command-body-input'
import { getFlagOrStdinPayload } from './flag-or-stdin-payload'
import { readApiKeyFromStdin } from './stdin-api-key'
import { STDIN_FIRST_BYTE_LIMIT_MS } from './stdin-first-byte-limit'

const HANDLERS = {
  ...BOT_IMPORT_HANDLERS,
  ...BOT_ITEM_HANDLERS,
  ...BOT_REPLY_HANDLERS,
  ...PELAGO_ARTIFACT_HANDLERS,
  ...PELAGO_PIPELINE_HANDLERS,
  ...ZTC_BOT_CARD_HANDLERS,
  ...ZTC_EVENT_HANDLERS
}

const originalStdin = Object.getOwnPropertyDescriptor(process, 'stdin')!
let stdin: PassThrough

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubEnv('ORCA_AGENT_SESSION_ID', 'session-1')
  stdin = new PassThrough()
  Object.defineProperty(process, 'stdin', { value: stdin, configurable: true })
})

afterEach(() => {
  Object.defineProperty(process, 'stdin', originalStdin)
  vi.unstubAllEnvs()
  vi.useRealTimers()
})

function run(command: keyof typeof HANDLERS, flags: Record<string, string>): Promise<unknown> {
  const call = vi.fn(async () => ({ result: {} }))
  return Promise.resolve(
    HANDLERS[command]!({
      flags: new Map(Object.entries(flags)),
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: these handlers only use client.call.
      client: { call } as unknown as HandlerContext['client'],
      json: true,
      cwd: process.cwd(),
      rawArgs: []
    })
  )
}

/** `pending` until the promise settles, then its error message or `resolved`. */
function track(promise: Promise<unknown>): { state: string } {
  const tracked = { state: 'pending' }
  promise.then(
    () => (tracked.state = 'resolved'),
    (error: Error) => (tracked.state = error.message)
  )
  return tracked
}

describe('bot commands stop waiting for a silent stdin', () => {
  it.each<[keyof typeof HANDLERS, Record<string, string>, string]>([
    ['bot card upsert', { 'card-id': 'c1', file: '-' }, '--file <path>'],
    [
      'bot card patch',
      { 'card-id': 'c1', series: 's', x: 'a', y: '1', 'detail-file': '-' },
      '--detail-file <path>'
    ],
    ['bot artifact verify', { title: 't', text: 'x', 'claims-file': '-' }, '--claims-json <json>'],
    ['bot pipeline upsert', { file: '-' }, '--file <path>'],
    ['bot pipeline run', { 'pipeline-id': 'p1', 'input-file': '-' }, '--input <json>'],
    ['bot return', { file: '-' }, '--data <json>'],
    ['event emit', { type: 'x.y', file: '-' }, '--payload <json>'],
    ['event rules upsert', { file: '-' }, '--file <path>'],
    ['bot reply', { 'card-file': '-' }, '--card-file <path>'],
    ['bot reply', { 'text-file': '-' }, '--text <text>'],
    ['bot item add', { title: 't', 'description-file': '-' }, '--description <text>'],
    ['bot import read', { path: '-' }, 'name a file or folder']
  ])('%s %j', async (command, flags, alternative) => {
    const tracked = track(run(command, flags))
    await vi.advanceTimersByTimeAsync(STDIN_FIRST_BYTE_LIMIT_MS - 1)
    expect(tracked.state).toBe('pending')
    await vi.advanceTimersByTimeAsync(1)
    expect(tracked.state).toMatch(
      /^Nothing arrived on standard input within 15 seconds\. Pipe the /
    )
    expect(tracked.state).toContain(alternative)
    expect(stdin.destroyed).toBe(true)
  })

  it('has no limit once the first byte arrived', async () => {
    const tracked = track(run('bot pipeline upsert', { file: '-' }))
    await vi.advanceTimersByTimeAsync(10_000)
    stdin.write('{"name":')
    await vi.advanceTimersByTimeAsync(600_000)
    expect(tracked.state).toBe('pending')
    stdin.end('"x"}')
    await vi.advanceTimersByTimeAsync(0)
    expect(tracked.state).not.toBe('pending')
    expect(tracked.state).not.toContain('Nothing arrived')
  })
})

describe('other readers keep waiting', () => {
  it.each<[string, () => Promise<unknown>]>([
    ['--value-stdin', () => getFlagOrStdinPayload(new Map([['value-stdin', true]]), 'value')],
    ['--text-stdin', () => getFlagOrStdinPayload(new Map([['text-stdin', true]]), 'text')],
    ['an API key', () => readApiKeyFromStdin({ name: 'a key', pipeExample: 'x', maxLength: 100 })],
    ['--body-file -', () => readTextOrFileFlag(new Map([['body-file', '-']]), '.', 'body', true)]
  ])('%s', async (_name, read) => {
    const tracked = track(read())
    await vi.advanceTimersByTimeAsync(600_000)
    expect(tracked.state).toBe('pending')
    stdin.end('typed-late')
    await vi.advanceTimersByTimeAsync(0)
    expect(tracked.state).toBe('resolved')
  })
})

describe('a real process', () => {
  beforeEach(() => {
    vi.useRealTimers()
  })

  it('exits by itself when its open stdin stays silent', async () => {
    const url = pathToFileURL(
      join(process.cwd(), 'src/cli/arguments/stdin-first-byte-limit.ts')
    ).href
    const script = `import(${JSON.stringify(url)}).then(async ({ readStdinChunks }) => {
      try {
        for await (const chunk of readStdinChunks(process.stdin, { ms: 200, nothingArrived: () => new Error('silent') })) void chunk
      } catch (error) { console.log(error.message); process.exitCode = 3 }
    })`
    const child = spawn(process.execPath, ['-e', script], { stdio: ['pipe', 'pipe', 'ignore'] })
    let output = ''
    child.stdout.on('data', (chunk) => (output += String(chunk)))
    // The write end of the pipe stays open for as long as the child lives.
    const code = await new Promise((resolve) => child.on('close', resolve))
    expect({ code, output: output.trim() }).toEqual({ code: 3, output: 'silent' })
  })
})

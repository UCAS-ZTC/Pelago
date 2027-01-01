// Stand-in `codex app-server` that really runs commands, in the order of events of Codex 0.180: a command it asks about
// is announced, asked about, then run; any other is already running when it is announced.
// argv: <file for notes> <answer to windowsSandbox/readiness, or "unknown">. A turn's text is JSON: [{ command, asks }].
import { execFile } from 'node:child_process'
import { appendFileSync } from 'node:fs'
import { createInterface } from 'node:readline'

const [notesFile, readiness] = process.argv.slice(2)
const note = (entry) => appendFileSync(notesFile, `${JSON.stringify(entry)}\n`)
const say = (frame) => process.stdout.write(`${JSON.stringify(frame)}\n`)
const threadId = 'stand-in-thread'
const waiting = new Map()
let turns = 0
let items = 0

const run = (command) =>
  new Promise((done) => {
    const child = execFile('bash', ['-c', command], { cwd: process.cwd() }, (error, stdout) =>
      done({ exitCode: child.exitCode ?? 1, aggregatedOutput: stdout, status: error ? 'failed' : 'completed' })
    )
  })

async function step(tell, turnId, { command, asks }) {
  const item = { type: 'commandExecution', id: `cmd-${(items += 1)}`, command, cwd: process.cwd() }
  const begun = asks ? null : run(command)
  tell('item/started', { turnId, item: { ...item, status: 'inProgress' } })
  let end
  if (begun) {
    end = await begun
  } else {
    const askedAt = performance.now()
    const decision = await new Promise((resolve) => {
      waiting.set(`ask-${item.id}`, resolve)
      say({
        id: `ask-${item.id}`,
        method: 'item/commandExecution/requestApproval',
        params: { threadId, turnId, itemId: item.id, command, cwd: process.cwd() }
      })
    })
    note({ answered: command, decision, ms: performance.now() - askedAt })
    end = decision === 'accept' ? await run(command) : { status: 'declined', exitCode: null }
  }
  tell('item/completed', { turnId, item: { ...item, ...end } })
}

async function turn({ input, clientUserMessageId }) {
  const turnId = `turn-${(turns += 1)}`
  const tell = (method, params) => say({ method, params: { threadId, ...params } })
  tell('turn/started', { turn: { id: turnId, status: 'inProgress' } })
  const asked = { type: 'userMessage', id: `u-${turnId}`, clientId: clientUserMessageId, content: [] }
  tell('item/started', { turnId, item: asked })
  tell('item/completed', { turnId, item: asked })
  for (const one of JSON.parse(input.find(({ type }) => type === 'text').text)) {
    await step(tell, turnId, one)
  }
  tell('item/completed', { turnId, item: { type: 'agentMessage', id: `a-${turnId}`, text: 'Done.' } })
  tell('turn/completed', { turn: { id: turnId, status: 'completed' } })
}

createInterface({ input: process.stdin }).on('line', (line) => {
  const { id, method, params, result } = JSON.parse(line)
  if (method === undefined) {
    waiting.get(id)?.(result?.decision)
    waiting.delete(id)
    return
  }
  if (id === undefined) {
    return
  }
  note({ method, params })
  const reply = (value) => say({ id, result: value })
  switch (method) {
    case 'thread/start':
    case 'thread/resume':
      return reply({ thread: { id: threadId, turns: [] }, model: 'stand-in' })
    case 'turn/start':
      reply({ turn: { id: `turn-${turns + 1}`, status: 'inProgress' } })
      return void turn(params)
    case 'windowsSandbox/readiness':
      return readiness === 'unknown'
        ? say({ id, error: { code: -32601, message: 'method not found' } })
        : reply({ status: readiness })
    case 'config/read':
      return reply({ config: {}, origins: {} })
    case 'model/list':
    case 'skills/list':
    case 'thread/backgroundTerminals/list':
    case 'thread/turns/list':
      return reply({ data: [], nextCursor: null })
    default:
      return reply({})
  }
})

// Stand-in `codex app-server` that really runs commands, in the order of events of Codex 0.180: a command it asks about
// is announced, asked about, then run; any other is already running when it is announced.
// argv: <file for notes> <answer to windowsSandbox/readiness, or "unknown">. A turn's text is JSON: a list of
// { command, asks, type }. Without `asks` the rule files decide as in Codex; `type` is typed while the command runs.
import { execFile } from 'node:child_process'
import { appendFileSync, existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'

const [notesFile, readiness] = process.argv.slice(2)
const note = (entry) => appendFileSync(notesFile, `${JSON.stringify(entry)}\n`)
const say = (frame) => process.stdout.write(`${JSON.stringify(frame)}\n`)
const threadId = 'stand-in-thread'
const waiting = new Map()
let turns = 0
let rules = []

/** The rule files Codex reads when a thread opens: the user's, then the project's if the folder is trusted. */
function readRules(config) {
  const isTrusted = config?.projects?.[process.cwd()]?.trust_level === 'trusted'
  const folders = [process.env.CODEX_HOME, ...(isTrusted ? [join(process.cwd(), '.codex')] : [])]
  const files = folders
    .map((folder) => join(folder, 'rules'))
    .filter((folder) => existsSync(folder))
    .flatMap((folder) => readdirSync(folder).sort().map((name) => readFileSync(join(folder, name), 'utf8')))
  const found = []
  try {
    const rule = ({ pattern, decision = 'allow' }) => found.push({ pattern, decision })
    for (const text of files) {
      const script = text.replace(/#.*/g, '').replace(/prefix_rule\(([^()]*)\)/g, 'rule({$1})').replace(/\b(pattern|decision)\s*=/g, '$1:')
      // oxlint-disable-next-line no-new-func -- the stand-in reads rule files of its own test only.
      new Function('rule', script)(rule)
    }
    return found
  } catch {
    // As Codex: one file with a mistake sets all of them aside.
    return []
  }
}

/** Every part must be allowed by a rule, and the strictest rule counts. Nothing known: ask, since there is no sandbox. */
function rulesAsk(command) {
  return command.split(/&&|;/).some((part) => {
    const words = part.trim().split(/\s+/)
    const hits = rules.filter(({ pattern }) =>
      pattern.every((word, at) => (Array.isArray(word) ? word.includes(words[at]) : word === words[at]))
    )
    return hits.length === 0 || hits.some(({ decision }) => decision !== 'allow')
  })
}
let items = 0

/** As Codex: every skill in the home folder of whoever started it. */
function userSkills() {
  const folder = join(process.env.HOME, '.agents', 'skills')
  return (existsSync(folder) ? readdirSync(folder) : []).map((name) => ({
    name,
    description: name,
    path: join(folder, name, 'SKILL.md'),
    scope: 'user',
    enabled: true
  }))
}

const run = (command) =>
  new Promise((done) => {
    const child = execFile('bash', ['-c', command], { cwd: process.cwd() }, (error, stdout) =>
      done({ exitCode: child.exitCode ?? 1, aggregatedOutput: stdout, status: error ? 'failed' : 'completed' })
    )
  })

async function step(tell, turnId, { command, asks = rulesAsk(command), type = [] }) {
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
  for (const { shown, stdin } of type) {
    tell('item/commandExecution/outputDelta', { turnId, itemId: item.id, delta: shown })
    tell('item/commandExecution/terminalInteraction', { turnId, itemId: item.id, processId: '1', stdin })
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
      rules = readRules(params.config)
      return reply({ thread: { id: threadId, turns: [] }, model: 'stand-in' })
    case 'turn/start':
      reply({ turn: { id: `turn-${turns + 1}`, status: 'inProgress' } })
      return void turn(params)
    case 'windowsSandbox/readiness':
      return readiness === 'unknown'
        ? say({ id, error: { code: -32601, message: 'method not found' } })
        : reply({ status: readiness })
    case 'config/read':
      return reply({
        config: {},
        origins: {},
        layers: [
          ...(existsSync(join(process.cwd(), '.codex'))
            ? [{ name: { type: 'project', dotCodexFolder: join(process.cwd(), '.codex') }, disabledReason: 'not trusted' }]
            : []),
          { name: { type: 'user', file: join(process.env.CODEX_HOME, 'config.toml'), profile: null }, disabledReason: null }
        ]
      })
    case 'skills/list':
      return reply({ data: params.cwds.map((cwd) => ({ cwd, skills: userSkills(), errors: [] })) })
    case 'model/list':
    case 'thread/backgroundTerminals/list':
    case 'thread/turns/list':
      return reply({ data: [], nextCursor: null })
    default:
      return reply({})
  }
})

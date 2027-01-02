// Stands in for an engine in tests, as a real process with real command servers: `acp` speaks as Antigravity does,
// `app-server` as Codex. usage: node stand-in-engine.mjs <acp|app-server|command-server> <folder>
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'

const [role, folder] = process.argv.slice(2)
const note = (event, fields = {}) =>
  appendFileSync(
    join(folder, 'engines.jsonl'),
    `${JSON.stringify({ event, pid: process.pid, cwd: process.cwd(), ...fields })}\n`
  )

if (role === 'writer') {
  // A command that takes its time: it writes its file once the test says go, unless it was ended before.
  const look = setInterval(() => {
    if (existsSync(join(folder, 'go'))) {
      clearInterval(look)
      writeFileSync(join(folder, process.argv[4]), 'written')
    }
  }, 20)
} else if (role === 'waiter') {
  // A slow look-up: it ends when the test says so, in success or not, and then prints what it found.
  const end = join(folder, `end-${process.argv[4]}`)
  const look = setInterval(() => {
    if (!existsSync(folder)) {
      process.exit(0)
    }
    if (existsSync(end)) {
      clearInterval(look)
      process.stdout.write(`found ${process.argv[4]}\n`, () => process.exit(readFileSync(end, 'utf8') === 'fail' ? 3 : 0))
    }
  }, 20)
} else if (role === 'command-server') {
  process.stdin.resume()
  process.stdin.on('end', () => process.exit(0))
} else {
  note('start', { role: process.env.STAND_IN_ROLE })
  const say = (frame) => process.stdout.write(`${JSON.stringify(frame)}\n`)
  const servers = []
  const startServers = () => {
    for (let n = 0; n < Number(process.env.STAND_IN_SERVERS ?? 0); n += 1) {
      servers.push(
        spawn(process.execPath, [process.argv[1], 'command-server', folder], {
          stdio: ['pipe', 'ignore', 'ignore']
        })
      )
    }
  }
  const pastOf = (id) => {
    const file = join(folder, `${id}.json`)
    return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : []
  }
  // What an engine keeps of a conversation is its own; the reply shows that it has it again.
  const answer = (id, text) => {
    const past = [...pastOf(id), text]
    writeFileSync(join(folder, `${id}.json`), JSON.stringify(past))
    note('prompt', { id, text, ...(process.env.STAND_IN_SERVICE ? { service: process.env.STAND_IN_SERVICE } : {}) })
    // `[[says ...]]` is the answer itself, written as in a web address.
    const words = /\[\[says ([^\]]+)\]\]/.exec(ownPart(text))?.[1]
    if (words) {
      return decodeURIComponent(words)
    }
    return process.env.STAND_IN_SERVICE ? `done by ${process.env.STAND_IN_MODEL}` : `answer ${past.length}`
  }
  const opened = (event, id) => {
    note(event, { id })
    startServers()
    return id
  }
  const fresh = () => `chat-${process.pid}-${Date.now()}`
  /** What is asked of this employee: below it a task repeats the orders it came from, which are for others to carry out. */
  const ownPart = (text) => text.split('\nWhat your part is for, word for word')[0]
  /** `[[writes a.txt]]` and `[[shows 8000]]`, a web page, start a command that goes on past the turn; `[[works]]` keeps the turn open until it is stopped. */
  const startCommands = (text) => {
    for (const [, file] of text.matchAll(/\[\[writes ([\w.-]+)\]\]/g)) {
      spawn(process.execPath, [process.argv[1], 'writer', folder, file], { stdio: 'ignore' })
    }
    for (const [, port] of text.matchAll(/\[\[shows (\d+)\]\]/g)) {
      spawn('python3', ['-m', 'http.server', port, '--bind', '127.0.0.1'], { cwd: folder, stdio: 'ignore' })
    }
    return text.includes('[[works]]')
  }
  /** `[[did touch a.txt]]` is a command that ran and ended before the answer. */
  const commandIn = (text) => /\[\[did ([^\]]+)\]\]/.exec(text)?.[1]
  /** The model service the chat runs on in place of the program's own account. */
  const service = process.env.STAND_IN_SERVICE
  /** The account, or the service, is empty once the test wrote this file. */
  const hasNoQuota = () => existsSync(join(folder, `no-quota-${service || role}`))
  const QUOTA_WORDS = 'Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 2h30m0s.'
  /** `[[runs cups]]` is a command as the engine itself tells of it, which outlives the turn; `[[keeps page]]` is a web page,
   *  which Antigravity is told to keep as a daemon; `[[asks cups]]` runs on too, and Codex asks for a yes first.
   *  `[[wants cups]]` asks on both, and the turn lasts as long as the command. */
  const reported = (text) =>
    [...text.matchAll(/\[\[(runs|keeps|asks|wants) ([\w.-]+)\]\]/g)].map(([, how, name]) => ({
      name,
      isKept: how === 'keeps',
      asks: how === 'asks' || how === 'wants',
      waits: how === 'wants',
      callId: `call-${name}`,
      command: how === 'keeps' && role !== 'acp' ? 'python3 -m http.server 18233' : `node waiter ${name}`,
      begin: (ended) => {
        let output = ''
        const child = spawn(process.execPath, [process.argv[1], 'waiter', folder, name], { stdio: ['ignore', 'pipe', 'ignore'] })
        child.stdout.on('data', (data) => (output += data))
        child.on('close', (code) => ended({ output, code }))
        return child
      }
    }))
  /** `[[steps]]`: talk, a command, talk, a changed file, and then a result in two messages, the first of two paragraphs. */
  const STEPS = {
    first: 'Let me create the page.',
    second: 'The file is empty, I write it again.',
    result: ['The page is done.\n\nIt has one title.', 'Nothing else was changed.']
  }
  let interrupt = null
  /** What was asked of Pelago and waits for its answer. */
  const answers = new Map()
  /** `[[thinks a]]`: the model is at its first step until the test writes `end-a`. */
  const thinks = async (order) => {
    const name = /\[\[thinks ([\w.-]+)\]\]/.exec(order)?.[1]
    while (name && !existsSync(join(folder, `end-${name}`))) {
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
  }
  /** The run of Antigravity's model as its server and its log show it (1.6, 2027-01-02). A prompt that comes while one
   *  runs makes that one end at once and is read with the next step. While a permission is asked for, it is refused. A no
   *  ends the run; then a prompt that was not read yet waits for a run that nobody begins, also after a cancel. */
  const agy = {
    run: null,
    begin(sessionId, reply) {
      this.run = { sessionId, reply, unread: [], isAsking: false, isWatching: false, isStuck: false }
      return this.run
    },
    takes(id, sessionId, told, reply) {
      const { run } = this
      if (existsSync(join(folder, 'refuses'))) {
        // For a reason of its own, which has nothing to do with a question.
        note('refused', { id: sessionId, text: told })
        say({ jsonrpc: '2.0', id, error: { code: -32602, message: 'This prompt is too long.' } })
        return false
      }
      if (!run) {
        return true
      }
      if (run.isAsking) {
        note('refused', { id: sessionId, text: told })
        const message = `Can't add this prompt to session ${sessionId}: the running prompt is waiting for a permission or question answer; answer it or send session/cancel, then send this prompt again.`
        say({ jsonrpc: '2.0', id, error: { code: -32600, message } })
        return false
      }
      note('added', { id: sessionId, text: told })
      run.reply({ stopReason: 'end_turn' })
      run.reply = reply
      run.unread.push(told)
      if (run.isWatching) {
        this.read(run)
      }
      return false
    },
    read(run) {
      for (const text of run.unread.splice(0)) {
        note('read', { id: run.sessionId, text })
      }
    },
    end(run, stopReason) {
      if (this.run === run) {
        this.run = null
        run.reply({ stopReason })
      }
    },
    cancel() {
      const { run } = this
      if (run?.isStuck) {
        note('cancel-unanswered', { id: run.sessionId })
      } else if (run) {
        this.end(run, 'cancelled')
      }
    }
  }
  const agyAsks = async (run, order, answer, update) => {
    const { sessionId } = run
    const say1 = (sessionUpdate, text) => update({ sessionUpdate, messageId: `m-${randomUUID()}`, content: { type: 'text', text } })
    say1('agent_thought_chunk', 'I look at it.')
    await thinks(order)
    update({ sessionUpdate: 'usage_update', used: 100, size: 1000 })
    for (const { callId, command, begin } of reported(order)) {
      const call = { toolCallId: callId, title: command, kind: 'execute', rawInput: { CommandLine: command } }
      update({ sessionUpdate: 'tool_call', status: 'in_progress', ...call })
      update({ sessionUpdate: 'tool_call_update', toolCallId: callId, status: 'pending' })
      run.isAsking = true
      // `[[late]]`: its question is on the way, and Pelago does not know of it before the test writes `end-late`.
      await thinks(order.includes('[[late]]') ? '[[thinks late]]' : '')
      const { outcome } = await new Promise((resolve) => {
        const id = `ask-${callId}-${process.pid}`
        answers.set(id, resolve)
        const options = [
          { optionId: 'once', kind: 'allow_once', name: 'Allow once' },
          { optionId: 'deny', kind: 'reject_once', name: 'Reject once' }
        ]
        say({ jsonrpc: '2.0', id, method: 'session/request_permission', params: { sessionId, toolCall: { ...call, status: 'pending' }, options } })
      })
      run.isAsking = false
      if (agy.run !== run) {
        return
      }
      update({ sessionUpdate: 'tool_call_update', toolCallId: callId, status: 'in_progress' })
      if (outcome?.optionId !== 'once') {
        update({ sessionUpdate: 'tool_call_update', toolCallId: callId, status: 'failed' })
        if (run.unread.length > 0) {
          run.isStuck = true
          note('idle', { id: sessionId, text: `IDLE while ${run.unread.length} of the turn's ${run.unread.length + 1} user inputs are still to arrive; waiting for the turn's run` })
          return
        }
        agy.end(run, 'end_turn')
        return
      }
      run.isWatching = true
      agy.read(run)
      const code = await new Promise((resolve) => begin((ended) => resolve(ended.code)))
      run.isWatching = false
      update({ sessionUpdate: 'tool_call_update', toolCallId: callId, status: code ? 'failed' : 'completed', rawOutput: { exit_code: code } })
    }
    agy.read(run)
    say1('agent_thought_chunk', 'I have all I need.')
    say1('agent_message_chunk', answer)
    agy.end(run, 'end_turn')
  }
  const textOf = (blocks) => blocks.map((block) => block.text ?? '').join('\n')
  let turns = 0
  let mode = 'default'
  const options = () => ({
    configOptions: [
      {
        id: 'mode',
        name: 'Mode',
        category: 'mode',
        type: 'select',
        currentValue: mode,
        options: ['default', 'accept-edits', 'auto'].map((value) => ({ value, name: value }))
      }
    ]
  })

  const acp = async ({ id, method, params }) => {
    const reply = (result) => say({ jsonrpc: '2.0', id, result })
    switch (method) {
      case 'initialize':
        return reply({
          protocolVersion: 1,
          agentCapabilities: {
            loadSession: true,
            sessionCapabilities: { resume: {}, close: {} }
          }
        })
      case 'session/new':
        return reply({ sessionId: opened('new', fresh()), ...options() })
      case 'session/load':
      case 'session/resume':
        opened('resume', params.sessionId)
        return reply(options())
      case 'session/prompt': {
        const told = textOf(params.prompt)
        const order = ownPart(told)
        if (!agy.takes(id, params.sessionId, told, reply)) {
          return undefined
        }
        const text = answer(params.sessionId, told)
        if (startCommands(order)) {
          agy.begin(params.sessionId, reply)
          return undefined
        }
        const update = (fields) =>
          say({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: params.sessionId, update: fields } })
        if (reported(order).some(({ waits }) => waits)) {
          return agyAsks(agy.begin(params.sessionId, reply), order, text, update)
        }
        const speak = (words) =>
          update({ sessionUpdate: 'agent_message_chunk', messageId: `m-${randomUUID()}`, content: { type: 'text', text: words } })
        if (order.includes('[[steps]]')) {
          const step = (toolCallId, kind, content) => {
            const call = { toolCallId, title: toolCallId, kind, ...(kind === 'execute' ? { rawInput: { command: 'echo ok' } } : {}) }
            update({ sessionUpdate: 'tool_call', status: 'in_progress', ...call })
            update({ sessionUpdate: 'tool_call_update', status: 'completed', ...call, content: [content] })
          }
          speak(STEPS.first)
          step('step-1', 'execute', { type: 'content', content: { type: 'text', text: 'ok' } })
          speak(STEPS.second)
          step('step-2', 'edit', { type: 'diff', path: join(folder, 'page.html'), oldText: '', newText: 'hi' })
          STEPS.result.forEach(speak)
          return reply({ stopReason: 'end_turn' })
        }
        const command = commandIn(order)
        if (command) {
          const toolCallId = `c-${Date.now()}`
          const call = { toolCallId, title: command, kind: 'execute', rawInput: { command } }
          update({ sessionUpdate: 'tool_call', status: 'in_progress', ...call })
          update({
            sessionUpdate: 'tool_call_update',
            status: 'completed',
            ...call,
            content: [{ type: 'content', content: { type: 'text', text: 'ok' } }]
          })
        }
        for (const { callId, command, name, isKept, begin } of reported(order)) {
          const rawInput = { CommandLine: command, ...(isKept ? { IsDaemon: true } : {}) }
          update({ sessionUpdate: 'tool_call', toolCallId: callId, title: command, kind: 'execute', status: 'in_progress', rawInput })
          begin(({ output, code }) => {
            update({
              sessionUpdate: 'tool_call_update', toolCallId: callId, status: code ? 'failed' : 'completed',
              rawOutput: { exit_code: code }, content: [{ type: 'content', content: { type: 'text', text: output } }]
            })
            // Antigravity goes on with the outcome by itself, unless a test wants to see that fail.
            if (!existsSync(join(folder, 'sleeps'))) {
              note('woke', { text: name })
              speak(`woke with ${name}`)
            }
          })
        }
        speak(hasNoQuota() ? `\u26a0 ${QUOTA_WORDS}` : text)
        return reply({ stopReason: 'end_turn' })
      }
      case 'session/cancel':
        agy.cancel()
        return undefined
      case 'session/set_config_option':
        mode = params.configId === 'mode' ? params.value : mode
        return reply(options())
      default:
        return id === undefined ? undefined : reply({})
    }
  }

  /** The commands that run since Pelago said yes. */
  const terminals = new Map()
  const codex = async ({ id, method, params }) => {
    const reply = (result) => say({ id, result })
    switch (method) {
      case 'thread/start':
        return reply({ thread: { id: opened('new', fresh()), turns: [] }, model: 'stand-in' })
      case 'thread/resume':
        opened('resume', params.threadId)
        return reply({ thread: { id: params.threadId, turns: [] }, model: 'stand-in' })
      case 'turn/start': {
        const { threadId, clientUserMessageId } = params
        const turnId = `turn-${process.pid}-${(turns += 1)}`
        const tell = (name, fields) => say({ method: name, params: { threadId, ...fields } })
        reply({ turn: { id: turnId, status: 'inProgress' } })
        tell('thread/status/changed', { status: { type: 'active' } })
        tell('turn/started', { turn: { id: turnId, status: 'inProgress' } })
        const asked = { type: 'userMessage', id: `u-${turnId}`, clientId: clientUserMessageId, content: [] }
        tell('item/started', { turnId, item: asked })
        tell('item/completed', { turnId, item: asked })
        const told = textOf(params.input)
        const order = ownPart(told)
        const said = { type: 'agentMessage', id: `a-${turnId}`, text: answer(threadId, told) }
        if (startCommands(order)) {
          interrupt = () => {
            tell('thread/status/changed', { status: { type: 'idle' } })
            tell('turn/completed', { turn: { id: turnId, status: 'interrupted' } })
          }
          return undefined
        }
        if (order.includes('[[steps]]')) {
          const step = (item, done = {}) => {
            tell('item/started', { turnId, item: { ...item, ...(done.status ? { status: 'inProgress' } : {}) } })
            tell('item/completed', { turnId, item: { ...item, ...done } })
          }
          const speak = (words, n) => step({ type: 'agentMessage', id: `s${n}-${turnId}`, text: words })
          const change = { path: join(folder, 'page.html'), kind: { type: 'add' }, diff: 'hi' }
          speak(STEPS.first, 1)
          step(
            { type: 'commandExecution', id: `c-${turnId}`, command: 'echo ok', cwd: folder, commandActions: [] },
            { status: 'completed', exitCode: 0, aggregatedOutput: 'ok' }
          )
          speak(STEPS.second, 2)
          step({ type: 'fileChange', id: `f-${turnId}`, changes: [change] }, { status: 'completed' })
          STEPS.result.forEach((words, n) => speak(words, n + 3))
          tell('thread/status/changed', { status: { type: 'idle' } })
          return tell('turn/completed', { turn: { id: turnId, status: 'completed' } })
        }
        const command = commandIn(order)
        if (command) {
          const ran = { type: 'commandExecution', id: `c-${turnId}`, command, cwd: folder, commandActions: [] }
          tell('item/started', { turnId, item: { ...ran, status: 'inProgress' } })
          tell('item/completed', {
            turnId,
            item: { ...ran, status: 'completed', exitCode: 0, aggregatedOutput: 'ok' }
          })
        }
        await thinks(order)
        for (const { callId, command, begin, waits } of reported(order).filter(({ asks }) => asks)) {
          // Codex tells of it before the yes: no process yet, and as if it were an ordinary command.
          const item = { type: 'commandExecution', id: callId, command, cwd: folder, source: 'agent', processId: null }
          tell('item/started', { turnId, item: { ...item, status: 'inProgress' } })
          const { decision } = await new Promise((resolve) => {
            answers.set(`ask-${callId}`, resolve)
            say({ id: `ask-${callId}`, method: 'item/commandExecution/requestApproval', params: { threadId, turnId, itemId: callId, command, cwd: folder } })
          })
          if (decision !== 'accept') {
            tell('item/completed', { turnId, item: { ...item, status: 'declined' } })
            continue
          }
          const ended = Promise.withResolvers()
          const child = begin(({ output, code }) => {
            terminals.delete(callId)
            tell('item/completed', { turnId, item: { ...item, processId: callId, status: code ? 'failed' : 'completed', aggregatedOutput: output, exitCode: code ?? 1 } })
            ended.resolve()
          })
          terminals.set(callId, child)
          if (waits) {
            await ended.promise
          }
        }
        for (const { callId, command, begin } of reported(order).filter(({ asks }) => !asks)) {
          const item = { type: 'commandExecution', id: callId, command, cwd: folder, source: 'unifiedExecStartup', processId: callId }
          tell('item/started', { turnId, item: { ...item, status: 'inProgress' } })
          begin(({ output, code }) =>
            tell('item/completed', {
              turnId, item: { ...item, status: code ? 'failed' : 'completed', aggregatedOutput: output, exitCode: code }
            })
          )
        }
        if (hasNoQuota()) {
          const error = { message: "You've hit your usage limit.", codexErrorInfo: 'usageLimitExceeded' }
          tell('error', { turnId, error, willRetry: false })
          tell('thread/status/changed', { status: { type: 'idle' } })
          return tell('turn/completed', { turn: { id: turnId, status: 'failed', error } })
        }
        tell('item/started', { turnId, item: { ...said, text: '' } })
        tell('item/completed', { turnId, item: said })
        tell('thread/status/changed', { status: { type: 'idle' } })
        return tell('turn/completed', { turn: { id: turnId, status: 'completed' } })
      }
      case 'turn/steer': {
        // Codex takes it at any time, also while it asks for a yes, and reads it with the next step.
        const { threadId, expectedTurnId: turnId, clientUserMessageId } = params
        const text = textOf(params.input)
        const asked = { type: 'userMessage', id: `u-${clientUserMessageId}`, clientId: clientUserMessageId, content: [] }
        note('added', { id: threadId, text })
        reply({ turnId })
        say({ method: 'item/started', params: { threadId, turnId, item: asked } })
        say({ method: 'item/completed', params: { threadId, turnId, item: asked } })
        note('read', { id: threadId, text })
        return undefined
      }
      case 'turn/interrupt':
        reply({})
        interrupt?.()
        interrupt = null
        return undefined
      case 'thread/backgroundTerminals/list':
        return reply({ data: [...terminals.keys()].map((itemId) => ({ itemId, processId: `p-${itemId}` })), nextCursor: null })
      case 'thread/backgroundTerminals/terminate': {
        const child = terminals.get(params.processId.slice(2))
        if (child) {
          await new Promise((resolve) => {
            child.on('close', resolve)
            child.kill('SIGKILL')
          })
        }
        return reply({ terminated: child !== undefined })
      }
      case 'config/read':
        return reply({ config: {}, origins: {} })
      case 'model/list':
      case 'skills/list':
      case 'thread/turns/list':
        return reply({ data: [], nextCursor: null })
      default:
        return id === undefined ? undefined : reply({})
    }
  }

  createInterface({ input: process.stdin }).on('line', (line) => {
    const frame = JSON.parse(line)
    if (!frame.method) {
      answers.get(frame.id)?.(frame.result ?? {})
      answers.delete(frame.id)
    }
    if (frame.method) {
      void (role === 'acp' ? acp : codex)(frame)
    }
  })
  // Like an engine that only lets go of its command servers: each ends because its input closes.
  process.stdin.on('end', () => process.exit(0))
}

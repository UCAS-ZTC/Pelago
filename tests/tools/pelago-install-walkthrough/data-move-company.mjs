// What a company may not lose when its folders move, beside what every update is checked for: keys,
// files with difficult names, shared memory, chats, and the entries in other programs.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { waitUntil, WRITER } from './company-before-update.mjs'
import { inPair, NEW, OLD } from './data-move-folders.mjs'
import { expect } from './windows-identity.mjs'

const MESSAGES = ['第一条：客户只在周二有空。', '第二条：报价单用新模板。']
const CHINESE_FILE = '投标书（终稿）.txt'
const home = process.env.USERPROFILE ?? ''
const CLAUDE_SETTINGS = path.join(home, '.claude', 'settings.json')
const CURSOR_TOOLS = path.join(home, '.cursor', 'mcp.json')
const OWN_HOOK = 'echo the-users-own-hook'

/** Claude and Cursor as Windows sees them: programs in PATH. They only tell a version. */
export function putOtherProgramsInPath(folder) {
  mkdirSync(folder, { recursive: true })
  for (const name of ['claude', 'cursor-agent']) {
    writeFileSync(path.join(folder, `${name}.cmd`), '@echo 2.1.50 (Claude Code)\r\n')
    writeFileSync(path.join(folder, name), '#!/bin/sh\necho "2.1.50 (Claude Code)"\n', { mode: 0o755 })
  }
  process.env.PATH = `${folder}${path.delimiter}${process.env.PATH}`
  mkdirSync(path.dirname(CLAUDE_SETTINGS), { recursive: true })
  mkdirSync(path.dirname(CURSOR_TOOLS), { recursive: true })
  const own = { hooks: { Stop: [{ hooks: [{ type: 'command', command: OWN_HOOK }] }] } }
  writeFileSync(CLAUDE_SETTINGS, JSON.stringify(own, null, 2))
}

/** Adds to the company of `buildOlderCompany`, while the published version runs. */
export async function fillCompany(app, model, tools) {
  const writer = await writerOf(app)
  const { folder } = await app.call('bots.tools.context', { botId: writer.id })
  const files = writeFiles(folder)
  const line = `投标资料放在 ${path.join(folder, CHINESE_FILE)}`
  await app.call('bots.shared.memory.add', { text: line })

  await app.call('mcpServers.add', { config: toolConfig('company-crm', tools.company) })
  await app.call('bots.tools.add', { botId: writer.id, config: toolConfig('own-notes', tools.own) })
  for (const text of MESSAGES) {
    await say(app, model, writer.id, text)
  }
  await expectKeysWork(app, model, tools, 'before')

  const { delegation } = await app.call('bots.delegation.dispatch', {
    toBot: writer.id,
    title: '等老板验收的任务',
    body: '请写一句结束语。'
  })
  await waitUntil('the open task to be handed in', async () =>
    (await app.call('bots.delegation.list')).delegations.some(
      (task) => task.delegationId === delegation.delegationId && task.status === 'submitted'
    )
  )

  await app.evaluate(`window.api.settings.set({ pelagoEnabledExternalAgents: ['claude', 'cursor'] }).then(() => true)`)
  await app.call('mcpServers.agentFiles.allow', { agent: 'cursor', allowed: true })
  await waitUntil('the entries in Claude and Cursor', () => leadsTo(OLD, true))
  const transcript = writeTranscript(folder)
  return { folder, files, line, transcript, tools }
}

const toolConfig = (name, tool) => ({
  name,
  url: tool.url,
  transport: 'http',
  headers: [{ key: 'Authorization', value: `Bearer ${tool.key}` }],
  allowPrivateNetwork: true
})

async function writerOf(app) {
  return (await app.call('bots.list')).bots.find((bot) => bot.name === WRITER)
}

/** An ordinary one, one with a Chinese name, and two whose paths are as long as Windows once allowed. */
function writeFiles(folder) {
  const paths = [
    path.join(folder, 'notes', 'visit.txt'),
    path.join(folder, CHINESE_FILE),
    // Two letters more in the new folder's name carry this one over the limit.
    fileWithPathOf(folder, 258),
    fileWithPathOf(folder, 330)
  ]
  return paths.map((file) => {
    const text = `内容 ${path.basename(file).length} ${Math.random()}\n`
    mkdirSync(path.dirname(file), { recursive: true })
    writeFileSync(file, text)
    return { path: path.relative(folder, file), text }
  })
}

function fileWithPathOf(folder, length) {
  let parent = folder
  while (length - parent.length > 120) {
    parent = path.join(parent, 'd'.repeat(90))
  }
  return path.join(parent, `${'f'.repeat(length - parent.length - 5)}.txt`)
}

/** Claude names the folder of a transcript after the place of the chat. */
const transcriptIn = (folder) =>
  path.join(home, '.claude', 'projects', folder.replace(/[^a-zA-Z0-9]/g, '-'), 'made-up-chat.jsonl')

function writeTranscript(folder) {
  const text = `${JSON.stringify({ type: 'user', cwd: folder, message: { role: 'user', content: '你好' } })}\n`
  mkdirSync(path.dirname(transcriptIn(folder)), { recursive: true })
  writeFileSync(transcriptIn(folder), text)
  return text
}

async function say(app, model, botId, text) {
  const asked = model.keyCount()
  await app.call('bots.chat.send', { botId, text })
  await waitUntil(`an answer to "${text}"`, () => model.keyCount() > asked)
  await new Promise((resolve) => setTimeout(resolve, 3000))
}

/** The app says that each key is saved; the services say that the right one arrives. */
async function expectKeysWork(app, model, tools, when) {
  const probe = await app.call('pelago.modelFabric.probeProvider', { providerId: 'stand-in' })
  expect(probe.ok === true, `${when}: the app says the model key works`)
  const { servers } = await app.call('mcpServers.list')
  const { server: company } = await app.call('mcpServers.details', { id: servers[0].id })
  const writer = await writerOf(app)
  const { server: own } = await app.call('bots.tools.details', { botId: writer.id, name: 'own-notes' })
  for (const [name, server] of Object.entries({ company, own })) {
    expect(server.headers[0]?.configured === true, `${when}: the app says the key of the ${name} tool is saved`)
  }
  await say(app, model, writer.id, `${when}: 请用工具查一下。`)
  await waitUntil(`both tools to be opened with their keys (${when})`, () =>
    Object.values(tools).every((tool) => tool.opened > (tool.openedBefore ?? 0))
  )
  for (const tool of Object.values(tools)) {
    tool.openedBefore = tool.opened
  }
  console.log(`ok: ${when}: the model and both tools were reached with the right keys`)
  expect(tools.company.wrong + tools.own.wrong + model.wrongKeyCount() === 0, `${when}: never with a wrong one`)
}

/** `pair` is the one in force. */
export async function checkFilledCompany(app, model, facts, pair) {
  const other = pair === NEW ? OLD : NEW
  const folder = inPair(pair, facts.folder)
  const writer = await writerOf(app)
  const context = await app.call('bots.tools.context', { botId: writer.id })
  expect(context.folder === folder, `the employee works in ${folder}`)
  for (const file of facts.files) {
    const at = path.join(folder, file.path)
    expect(
      existsSync(at) && readFileSync(at, 'utf8') === file.text,
      `the file is there, path of ${at.length} letters: ${path.basename(at).slice(0, 20)}`
    )
  }
  for (const text of MESSAGES) {
    await app.waitForText(text, 60_000)
  }
  await app.shot('chat-with-all-messages')
  const { memory } = await app.call('bots.shared.get', {})
  for (const line of [facts.line, ...(facts.laterLines ?? [])]) {
    expect(memory.includes(line.replace(facts.folder, folder)), `shared memory: ${line.slice(0, 12)}…`)
  }
  expect(!memory.includes(inPair(other, facts.folder)), 'no line of shared memory names the other folder')
  await expectKeysWork(app, model, facts.tools, pair === NEW ? 'after the move' : 'after the way back')
  await waitUntil('the entries in Claude and Cursor to lead to the folder in force', () => leadsTo(pair, true))
  expect(!leadsTo(other, false), 'no entry in Claude or Cursor leads to the other folder')
  expect(readFileSync(CLAUDE_SETTINGS, 'utf8').includes(OWN_HOOK), "the user's own hook in Claude stays")
  const transcript = transcriptIn(folder)
  expect(
    existsSync(transcript) && readFileSync(transcript, 'utf8') === facts.transcript,
    "Claude finds the employee's chat under the name of the folder in force"
  )
}

/** What the owner does after the move, before going back. */
export async function workAfterMove(app, facts) {
  const text = `写于迁移之后 ${Math.random()}\n`
  const folder = inPair(NEW, facts.folder)
  writeFileSync(path.join(folder, '迁移后的新文件.txt'), text)
  const line = '迁移之后定下：周五不开会。'
  await app.call('bots.shared.memory.add', { text: line })
  facts.files.push({ path: '迁移后的新文件.txt', text })
  facts.laterLines = [line]
}

/** `all`: both programs lead there. Otherwise: any of them does. */
function leadsTo(pair, all) {
  const hooks = plainText(CLAUDE_SETTINGS)
  const tools = plainText(CURSOR_TOOLS)
  const found = [
    hooks.includes(`${path.basename(pair.home)}/agent-hooks`),
    tools.includes(`orca_user_data_path`) && tools.includes(`${slashes(pair.data)}"`)
  ]
  return all ? found.every(Boolean) : found.some(Boolean)
}

const slashes = (text) => text.replace(/\\+/g, '/').toLowerCase()

/** Hooks of Windows can be PowerShell commands in base64. */
function plainText(file) {
  if (!existsSync(file)) {
    return ''
  }
  const text = readFileSync(file, 'utf8')
  const hidden = [...text.matchAll(/[A-Za-z0-9+/]{80,}={0,2}/g)].map(([part]) =>
    Buffer.from(part, 'base64').toString('utf16le')
  )
  return slashes([text, ...hidden].join('\n'))
}

/** No key in anything that is kept or printed: the files of this run and what the mover wrote. */
export function expectNoKeyIn(files, model, tools) {
  const keys = [model.key, tools.company.key, tools.own.key]
  const named = files.filter((file) => {
    const content = readFileSync(file, 'latin1')
    return keys.some((key) => content.includes(key))
  })
  expect(named.length === 0, `no key in ${files.length} logs and reports ${named.join(', ')}`.trim())
}

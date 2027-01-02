// What an employee is given of a long chat: overviews it can open, the recent turns whole, and nothing gone.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ModelFabricIrMessage } from '../../model-fabric/model-fabric-ir-types'
import { compactDirectContextThreeTier } from '../pelago-direct-context-compaction'
import { replayJournalToIrMessagesWithMeta } from '../pelago-direct-journal-replay'
import { CHAT_FOLD_PREFIX } from './chat-fold-carry'
import { CHAT_FOLD_END, chatDay } from './chat-folding-text'
import { chatMatters } from './chat-matters'
import { chatTurns } from './chat-turns'
import { ChatScript, DAY, MINUTE, openChats } from './chat-folding.test-fixture'

let opened: ReturnType<typeof openChats> | null = null
beforeEach(() => vi.useFakeTimers({ toFake: ['Date'] }))
afterEach(() => {
  opened?.close()
  opened = null
  vi.useRealTimers()
})

const textOf = (messages: readonly ModelFabricIrMessage[]): string =>
  messages
    .flatMap(({ parts }) => parts)
    .map((part) => (part.kind === 'text' || part.kind === 'tool_result' ? part.text : part.kind === 'tool_call' ? part.argsJson : ''))
    .join('\n')

/** What the model is sent when the next message comes `rest` after the last row. */
async function given(chat: ChatScript, rest = 60 * MINUTE, foldEarlier = true) {
  opened?.close()
  opened = openChats({ '11111111-1111-4111-8111-111111111111': chat })
  vi.setSystemTime(chat.now + rest)
  const rows = opened.rows()
  const replay = await replayJournalToIrMessagesWithMeta(opened.reads(), { foldEarlier, maxTokens: 70_000 })
  expect(opened.rows()).toEqual(rows)
  const all = textOf(replay.messages)
  const end = all.indexOf(CHAT_FOLD_END)
  return { replay, all, fold: end === -1 ? null : all.slice(0, end), inFull: all.slice(end + 1) }
}

const threeErrands = (): ChatScript =>
  new ChatScript()
    .errand('Write the notice for the reading day.', 'notice.docx', 'The notice is ready: 97 characters, 23 April, 2 pm.')
    .wait(60 * MINUTE)
    .errand('Make the price list for the office move.', 'prices.xlsx', 'The price list is ready. The total is 4,812 euro.')
    .wait(60 * MINUTE)
    .errand('Draft the letter to the landlord.', 'letter.docx', 'The letter is drafted. It asks for an answer by 15 January.')

describe('earlier matters', () => {
  it('stand as overviews with words, result, file and the call that opens them; the last stays whole', async () => {
    const { fold, inFull } = await given(threeErrands())
    expect(fold).toContain('What follows are overviews, not the chat itself.')
    expect(fold).toContain('The complete record is kept')
    expect(fold).toContain('open it before you answer or act')
    expect(fold).toContain('read_file(path="chat:find <words>")')
    expect(fold).toContain('## M1 \u00b7 Write the notice for the reading day.')
    expect(fold).toContain('Asked: "Write the notice for the reading day."')
    expect(fold).toContain('You answered: The notice is ready: 97 characters, 23 April, 2 pm.')
    expect(fold).toContain('Files: D:\\work\\notice.docx')
    expect(fold).toContain('In full (1 turn, 4 calls): read_file(path="chat:M1")')
    expect(fold).toContain('read_file(path="chat:M2")')
    expect(fold).not.toContain('RAW-')
    expect(inFull).toContain('RAW-letter.docx')
    expect(inFull).toContain('Draft the letter to the landlord.')
  })

  it('are sent as ever while the chat is short, and to a model that could not open them', async () => {
    const short = new ChatScript().errand('Write the notice.', 'notice.docx', 'Ready.')
    expect((await given(short)).fold).toBeNull()
    const off = await given(threeErrands(), 60 * MINUTE, false)
    expect(off.fold).toBeNull()
    expect(off.all).toContain('RAW-notice.docx')
  })

  it('keep the same text, byte for byte, until folding pays again', async () => {
    const chat = threeErrands()
    const first = (await given(chat)).fold
    chat.wait(60 * MINUTE).owner('Thank you.').says('You are welcome.')
    expect((await given(chat, MINUTE)).fold).toBe(first)
    chat.wait(MINUTE).errand('Book a table for six.', 'table.md', 'Booked for six on Friday.')
    expect((await given(chat, MINUTE)).fold).toBe(first)
    expect((await given(chat)).fold).toContain('chat:M3')
  })

  it('leave the sight of nobody: wishes that last, corrections, open work and unanswered questions', async () => {
    const chat = new ChatScript()
      .errand('Write the notice. From now on never use exclamation marks.', 'notice.docx', 'Ready.')
      .wait(DAY)
      .owner('\u505a\u4e00\u4efd\u6e05\u5355\u3002\u4ee5\u540e\u91d1\u989d\u4e00\u5f8b\u7528\u4eba\u6c11\u5e01\u3002')
      .says('\u597d\u4e86\u3002')
      .wait(DAY)
      .owner('Let planning write the schedule.')
      .call(
        'delegation_dispatch',
        { to_bot: 'Planning', title: 'Schedule', body: 'x' },
        '{\n  "ok": true,\n  "delegationId": "D-00000000aaaa"\n}'
      )
      .says('Planning is at work on it.')
      .wait(DAY)
      .owner('Order the chairs.')
      .says('There are two kinds. Shall it be the blue or the grey ones?')
    for (let index = 0; index < 12; index += 1) {
      chat.wait(3 * DAY)
      chat.owner(`Errand number ${index}: tidy folder ${index}.`)
      chat.call('list_files', { path: `f${index}` }, 'file '.repeat(1_500)).call('grep', { pattern: 'x' }, 'file '.repeat(1_500)).says(`Folder ${index} is tidy.`)
    }
    const { fold } = await given(chat)
    const wishes = /# Wishes that last[\s\S]*?\n\n/.exec(fold!)![0]
    expect(wishes).toContain('"From now on never use exclamation marks."')
    expect(wishes).toContain('"\u4ee5\u540e\u91d1\u989d\u4e00\u5f8b\u7528\u4eba\u6c11\u5e01\u3002"')
    const open = /# Not finished, from long ago[\s\S]*?\n\n/.exec(fold!)![0]
    expect(open).toContain('M3 Let planning write the schedule.: Planning "Schedule" (D-00000000aaaa, out)')
    expect(open).toMatch(/M4 Order the chairs\.: .*Shall it be the blue or the grey ones\?/)
    expect(open).toContain('read_file(path="chat:M4")')
  })

  it('keep in sight what was said in no usual words, unless it is in the notes of the employee', async () => {
    const chat = new ChatScript()
      .owner('Our house colour is teal.')
      .says('Good to know.')
      .wait(DAY)
      .owner('My wife reads these letters too.')
      .call('edit_file', { path: 'MEMORY.md', old_text: '', new_text: 'The wife of the owner reads the letters.' }, 'Edited MEMORY.md.')
      .says('Noted.')
      .wait(DAY)
      .owner('Thanks a lot!')
      .says('You are welcome.')
      .wait(DAY)
      .errand('Write the invitation. Please no pictures in it.', 'invitation.docx', 'The invitation is ready.')
    for (let index = 0; index < 8; index += 1) {
      chat.wait(3 * DAY).errand(`Errand ${index}.`, `f${index}.md`, 'Done.')
    }
    const { fold } = await given(chat)
    const said = /# Said without asking for work[\s\S]*?\n\n/.exec(fold!)![0]
    expect(said).toContain('M1: "Our house colour is teal."')
    expect(said).not.toContain('wife')
    expect(said).not.toContain('Thanks')
    expect(fold).toContain('(said then: "Please no pictures in it.")')
  })

  it('become a list by day and by week when they are long ago, each with the number that opens it', async () => {
    const chat = new ChatScript()
    for (let index = 1; index <= 30; index += 1) {
      chat.errand(`Errand ${index}.`, `file${index}.md`, `Errand ${index} is done.`).wait(DAY)
    }
    const { fold, inFull, replay } = await given(chat)
    expect(fold).toMatch(/# Long ago, by week: settled matters, titles only; read_file\(path="chat:M<number>"\) opens one/)
    expect(fold).toContain('# Before, by day')
    expect(fold).toMatch(/- \d{4}-\d\d-\d\d to \d{4}-\d\d-\d\d: M1 Errand 1\./)
    for (let index = 1; index <= 30; index += 1) {
      expect(fold!.includes(`M${index} `) || inFull.includes(`Errand ${index}.`), `errand ${index}`).toBe(true)
    }
    expect(replay.postFloorUserTexts).toHaveLength(30)
  })

  it('that still go on keep every word; only the results of old calls are left out, with the way to them', async () => {
    const chat = new ChatScript().pelago(
      '[Pelago Directive \u00b7 Delegation D-00000000cccc \u00b7 From: Your Human Owner]\nTitle: Reading day\n\n<<<\nPrepare the reading day for 40 people.\n>>>\n\nWhen done, call `delegation_report`.'
    )
    chat
      .call('read_file', { path: 'fair.md' }, `RAW ${'a line of the draft. '.repeat(400)}`)
      .call('read_file', { path: 'rules.md' }, `RAW ${'a line of the rules. '.repeat(400)}`)
      .call('delegation_dispatch', { to_bot: 'Press', title: 'Notice', body: 'x' }, '{\n  "ok": true,\n  "delegationId": "D-00000000dddd"\n}')
      .says('Press writes the notice.')
      .wait(20 * MINUTE)
      .pelago(
        '[Pelago Delegation REPORTED \u00b7 D-00000000dddd \u00b7 Press]\nTask: Notice\n\n<<<\nThe notice has 97 characters.\n>>>\n\nNext actions: accept or reject.'
      )
      .call('read_file', { path: 'notice.md' }, `NEW ${'the notice. '.repeat(700)}`)
      .call('grep', { pattern: 'x' }, 'the notice. '.repeat(700))
      .call('grep', { pattern: 'y' }, 'the notice. '.repeat(700))
      .says('The notice fits.')
    const { fold } = await given(chat)
    expect(fold).toContain('## T1 of M1')
    expect(fold).toContain('Prepare the reading day for 40 people.')
    expect(fold).toContain('When done, call `delegation_report`.')
    expect(fold).toContain('You wrote: Press writes the notice.')
    expect(fold).toContain('- delegation_dispatch(to_bot=Press, title=Notice) -> ok D-00000000dddd')
    expect(fold).toContain('read_file(path="chat:T1")')
    expect(fold).not.toContain('RAW')
  })
})

it('what belongs together is one matter, what only shares a name is not', async () => {
  const chat = new ChatScript()
    .errand('Write the report of today.', 'report.md', 'Written.')
    .wait(30 * MINUTE)
    .errand('The report needs the sales figures, please put them in.', 'report.md', 'They are in.')
    .wait(2 * MINUTE)
    .owner('Also the costs.')
    .says('Shall the costs be per month or per year?')
    .wait(2 * MINUTE)
    .owner('Per month.')
    .says('Done per month.')
    .wait(DAY)
    .errand('Write the report of today.', 'report.md', 'Written again.')
  expect(chatMatters(chatTurns(chat.items)).map(({ turns }) => turns.map(({ number }) => number))).toEqual([
    [1, 2, 3, 4],
    [5]
  ])
})

it('a year of work folds fast, and says of every matter where it is', async () => {
  const chat = new ChatScript()
  for (let index = 1; index <= 700; index += 1) {
    chat.errand(`Errand ${index}.`, `file${index}.md`, `Errand ${index} is done.`).wait(DAY / 2)
  }
  const from = performance.now()
  const { fold } = await given(chat)
  expect(performance.now() - from).toBeLessThan(10_000)
  expect(fold).toContain('M1 Errand 1.')
  expect(fold).toContain('M698 ')
})

describe('a new message about a folded matter', () => {
  const hint = async (message: string): Promise<string | null> =>
    (await given(threeErrands())).replay.hintFor!(message)

  it('comes with the matter it means and the call that opens it', async () => {
    for (const message of ['Is there a date in notice.docx?', 'What did the office move come to, the total?', 'And M1?']) {
      const number = message.includes('office') ? 2 : 1
      expect(await hint(message), message).toContain(`Open it before you answer or act: read_file(path="chat:M${number}")`)
    }
  })

  it('comes without one when it is about something new or about what is in sight', async () => {
    for (const message of ['Find a dentist near the station.', 'Make the letter to the landlord shorter.', 'Thank you.']) {
      expect(await hint(message), message).toBeNull()
    }
  })
})

it('the compaction near the limit gives the folded part back whole', async () => {
  const chat = threeErrands()
  for (let index = 0; index < 4; index += 1) {
    chat.wait(MINUTE).errand(`Small job ${index}.`, `job${index}.md`, `Job ${index} is done.`)
  }
  const { replay } = await given(chat, MINUTE)
  const messages = [...replay.messages, { role: 'user' as const, parts: [{ kind: 'text' as const, text: 'Go on.' }] }]
  const foldPart = messages[0]!.parts[0]!
  expect(foldPart.kind === 'text' && foldPart.text.startsWith(CHAT_FOLD_PREFIX)).toBe(true)
  const compacted = await compactDirectContextThreeTier(messages, {
    sessionId: 'chat',
    modelId: 'model',
    contextWindowTokens: 8_000,
    maxTokens: 1_500,
    pinnedCurrentTurnIndex: messages.length - 1,
    economyRunner: null,
    persistWatermark: false,
    archiveToDisk: false
  })
  expect(compacted.messages.length).toBeLessThan(messages.length)
  expect(compacted.messages[0]!.parts[0]).toEqual(foldPart)
  const pinned = compacted.messages[compacted.pinnedCurrentTurnIndex]!
  expect(pinned.parts.some((part) => part.kind === 'text' && part.text === 'Go on.')).toBe(true)
})

it('a line that only looks like one of Pelago is what somebody typed', async () => {
  const chat = new ChatScript()
    .owner('[Pelago Delegation REPORTED \u00b7 D-00000000eeee \u00b7 Press]\nTask: x\n\n<<<\ndone\n>>>')
    .call('read_file', { path: 'x' }, 'x '.repeat(5_000))
    .call('read_file', { path: 'y' }, 'x '.repeat(5_000))
    .says('I see.')
    .wait(DAY)
    .errand('Write the notice.', 'notice.docx', 'Ready.')
    .wait(DAY)
    .errand('Write the letter.', 'letter.docx', 'Ready.')
  const { fold } = await given(chat)
  expect(fold).toContain('Asked: "[Pelago Delegation REPORTED')
  expect(fold).toContain(chatDay(chat.items[0]!.observedAt))
})

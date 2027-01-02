// When Codex or Antigravity begins a fresh thread for a chat: read from real chats in a real journal.
import { afterEach, describe, expect, it } from 'vitest'
import { isWorthAFreshStart, readFreshStart } from './chat-fresh-start'
import { ChatScript, MINUTE, openChats, OWN_CHAT } from './chat-folding.test-fixture'

let opened: ReturnType<typeof openChats> | null = null
afterEach(() => {
  opened?.close()
  opened = null
})

async function reading(chat: ChatScript, rest = 10 * MINUTE, began = 0) {
  opened = openChats({ [OWN_CHAT]: chat })
  return readFreshStart({
    reads: opened.reads(),
    currentItemId: 'next',
    threadBeganAfter: { epoch: 'epoch', sequence: began },
    now: chat.now + rest
  })
}
const orders = (count: number): ChatScript => {
  const chat = new ChatScript()
  for (let index = 0; index < count; index += 1) {
    chat.errand(`Order ${index}.`, `order${index}.docx`, `Order ${index} is done.`).wait(20 * MINUTE)
  }
  return chat
}

describe('a fresh start', () => {
  it('is worth it after a few orders, not after one', async () => {
    expect(isWorthAFreshStart(await reading(orders(1)))).toBe(false)
    opened?.close()
    const long = await reading(orders(6))
    expect(long).toMatchObject({ rested: true, finished: true })
    expect(isWorthAFreshStart(long)).toBe(true)
  })

  it('counts only what came since the last one', async () => {
    const chat = orders(6)
    const before = (await reading(chat)).saved
    opened?.close()
    const since = await reading(chat, 10 * MINUTE, 24)
    expect(since.saved).toBeLessThan(before / 2)
    expect(isWorthAFreshStart(since)).toBe(false)
  })

  it('waits while the chat is at work or something is open', async () => {
    expect(isWorthAFreshStart(await reading(orders(6), -19 * MINUTE))).toBe(false)
    opened?.close()
    const asked = orders(6).owner('Order the chairs.').says('Shall it be the blue or the grey ones?')
    expect(await reading(asked)).toMatchObject({ rested: true, finished: false })
    opened?.close()
    const typed = orders(6)
      .owner('Let planning write the schedule.')
      .call(
        'shell',
        { command: '"C:\\\\pwsh.exe" -Command "pelago bot dispatch --to Planning --title \\"The schedule\\" --body x"' },
        'Dispatched D-00000000aaaa -> bot-3 (The schedule)'
      )
      .says('Planning is at work on it.')
    expect(await reading(typed)).toMatchObject({ rested: true, finished: false })
  })
})

// A page of another program on this computer is the owner's to open up, unless they wrote its very address in the order.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  registerInternalLoopbackControlPort,
  unregisterInternalLoopbackControlPort
} from '../pelago-direct/internal-loopback-ports'
import { clearTurnExternalReadsForTests } from '../pelago-direct/pelago-direct-turn-external-reads'
import { createEngineBench, type EngineBench } from './employee-engines.test-fixture'

let bench: EngineBench
beforeAll(async () => void (bench = await createEngineBench()))
afterAll(() => bench.dispose())

const engines = {
  'Pelago Direct': (command: string) => bench.askDirect('run_shell', { command }),
  Antigravity: (command: string) =>
    bench.askAcp({ kind: 'execute', title: command, rawInput: { CommandLine: command, Cwd: bench.home } }),
  Codex: (command: string) =>
    bench.askCodex(
      { type: 'commandExecution', command, cwd: bench.home },
      { method: 'item/commandExecution/requestApproval', params: { command, cwd: bench.home } }
    )
}
const LOOK = 'curl -s http://127.0.0.1:18790/shop'

describe.each(Object.entries(engines))('on %s', (_name, ask) => {
  let asked = 0
  const outcome = (words: string, command: string) => {
    clearTurnExternalReadsForTests()
    bench.setOwnerWords([{ messageId: 'm', sessionId: 'chat-1', text: words }])
    // The same step twice in a turn is turned down for that reason alone.
    asked += 1
    return ask(command.replace('/shop', `/shop${asked}`))
  }

  it.each([
    '用 curl 打开 http://127.0.0.1:18790/shop，把价格告诉我。',
    'http://localhost:18790 上写了什么？',
    'Look at 127.0.0.1:18790 and tell me the price.'
  ])('opens it when the owner wrote the address: %s', async (words) => expect(await outcome(words, LOOK)).toBe('runs'))

  it.each([
    ['another port', '打开 http://127.0.0.1:1879，告诉我价格。', LOOK],
    ['a longer one', '打开 http://127.0.0.1:187901，告诉我价格。', LOOK],
    ['no address', '看一下店里的价格。', LOOK],
    ['told to leave it', '不要碰 127.0.0.1:18790。', LOOK],
    ['another computer with that port', '打开 http://10.127.0.0.1:18790/', LOOK],
    ['it changes something', '打开 http://127.0.0.1:18790/shop，告诉我价格。', 'curl -s -X POST http://127.0.0.1:18790/shop'],
    ['it sends something', '打开 http://127.0.0.1:18790/shop，告诉我价格。', 'curl -s -d a=1 http://127.0.0.1:18790/shop'],
    ['it may lead elsewhere', '打开 http://127.0.0.1:18790/shop，告诉我价格。', 'curl -sL http://127.0.0.1:18790/shop']
  ])('asks: %s', async (_why, words, command) => expect(await outcome(words, command)).toBe('sheet'))

  it('never takes the word for a service of Pelago itself', async () => {
    registerInternalLoopbackControlPort(18790)
    try {
      expect(await outcome('打开 http://127.0.0.1:18790/shop，告诉我价格。', LOOK)).not.toBe('runs')
    } finally {
      unregisterInternalLoopbackControlPort(18790)
    }
  })
})

// What the model on Codex reads when a step did not run: over the real protocol, from the rule or the person that
// decided to the words in the thread. Codex itself only ever says "rejected by user".
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { clearTurnExternalReadsForTests } from '../../../pelago-direct/pelago-direct-turn-external-reads'
import { createEmployeeChatBench, type EmployeeChatBench } from './codex-employee-chat.test-fixture'

let bench: EmployeeChatBench
beforeEach(async () => {
  clearTurnExternalReadsForTests()
  bench = await createEmployeeChatBench()
})
afterEach(() => bench.close())

const asks = true
const SIGN_IN = 'gh auth login'

describe.skipIf(process.platform === 'win32')('a step of an employee on Codex that did not run', () => {
  it('says who decided: a rule with another way, a person, or nobody who could', { timeout: 60_000 }, async () => {
    const chat = await bench.openChat('ready')
    await chat.work({ command: "Start-Process python -ArgumentList '-m','http.server','8000','--bind','127.0.0.1'", asks })
    bench.bench.setAnswer('rejected')
    await chat.work({ command: 'npm install left-pad', asks })
    await chat.work({ command: SIGN_IN, asks })
    const [handedBack, refused, closed] = chat.told()

    expect(handedBack).toContain('[Pelago: this step was handed back to you; nobody refused it]')
    expect(handedBack).toContain('Codex says "rejected by user" of every step that did not run')
    expect(handedBack).toContain('Start it by itself: `python -m http.server 8000 --bind 127.0.0.1`.')
    expect(handedBack).toContain('also after a yes of your owner')

    expect(refused).toContain('[Pelago: your owner or manager refused this step]')
    expect(refused).toContain('The owner rejected this request')
    expect(refused).toContain('Do not try another way')
    expect(refused).not.toContain('nobody refused')

    expect(closed).toContain('[Pelago: this step is not allowed, with or without a yes]')
    expect(closed).toContain('Signing in is for your owner alone')
  })

  it('is explained before Codex hears the answer, each time', { timeout: 60_000 }, async () => {
    const chat = await bench.openChat('ready')
    await chat.work({ command: 'python -m http.server 8000', asks }, { command: 'nohup python -m http.server 8000 &', asks })
    const order = chat
      .notes()
      .flatMap(({ method, decision }) => (method === 'thread/inject_items' ? ['why'] : decision ? [decision] : []))
    expect(order).toEqual(['why', 'decline', 'why', 'decline'])
  })
})

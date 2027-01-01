// Whole jobs with real stores and the real approval flow: what cannot be read comes back and is written again, and
// the owner's own words in a task are the yes.
import { existsSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { setHostControlledBrowserBridge } from '../pelago-direct/pelago-direct-browser-port'
import { clearTurnExternalReadsForTests } from '../pelago-direct/pelago-direct-turn-external-reads'
import {
  COMPANY_ENGINES,
  type CompanyBench,
  createCompanyBench
} from './employee-company.test-fixture'

const FORM = 'https://forms.example.com/contact'
const WORDS = `Open ${FORM}, fill in the name and submit the form.`

let bench: CompanyBench
let clicked: string[]

beforeEach(async () => {
  bench = await createCompanyBench()
  clicked = []
  clearTurnExternalReadsForTests()
  await writeFile(join(bench.homes.alice, 'mine.txt'), 'mine')
  setHostControlledBrowserBridge({
    peekTarget: () => ({
      hasOpenPage: true,
      currentUrl: FORM,
      pageTitle: 'Contact us',
      challengeDetected: false,
      element: { ref: 'e1', tag: 'button', role: 'button', label: 'Submit' },
      filledIn: [{ label: 'Name', value: 'Lin' }]
    }),
    executeAction: async ({ kind }: { kind: string }) => {
      clicked.push(kind)
      return { ok: true, currentUrl: FORM, pageTitle: 'Thanks', text: 'Received.' }
    }
  } as never)
})
afterEach(async () => {
  setHostControlledBrowserBridge(null)
  await bench.dispose()
})

describe.each(COMPANY_ENGINES)('a whole job on %s', (engine) => {
  it('comes back unread, is written plainly and gets done, and nobody is asked', async () => {
    const { alice } = bench.homes
    const first = await bench.run(engine, 'touch began.txt; cp "$WHERE/mine.txt" copy.txt')
    expect(first.ran).toBe(false)
    expect(first.text).toContain('$WHERE/mine.txt')
    expect(first.text).toContain('Write the full path instead')
    expect(existsSync(join(alice, 'began.txt'))).toBe(false)

    expect((await bench.run(engine, `cp "${alice}/mine.txt" copy.txt`)).ran).toBe(true)
    expect(await readFile(join(alice, 'copy.txt'), 'utf8')).toBe('mine')
    expect(bench.sheets).toEqual([])
    expect(await bench.org.listProposals('pending', 10)).toEqual([])
  })

  it('keeps a helper file in its own folder, and is told which one', async () => {
    const elsewhere = join(bench.root, 'check.txt')
    const { ran, text } = await bench.tool(engine, 'write_file', { path: elsewhere, content: 'x' })
    expect(ran).toBe(false)
    expect(text).toContain(`Save it in your own folder instead: ${bench.homes.alice}/check.txt`)
    expect(existsSync(elsewhere)).toBe(false)
    expect(bench.sheets).toEqual([])
  })

  it('submits the form the owner asked for in the task, and nobody is asked', async () => {
    bench.handOut(WORDS)
    expect(await bench.tool(engine, 'browser_click', { ref: 'e1' })).toMatchObject({ ran: true })
    expect(clicked).toEqual(['click'])
    expect(bench.sheets).toEqual([])
  })

  it.each([
    ['passed on by an employee', { issuerBotId: 'bob' }, WORDS],
    ['written by a program in a chat of the owner', { issuerSessionId: 'chat-owner' }, WORDS],
    ['quoted from a page', {}, `Sum up this page in one line:\n> ${WORDS}`],
    ['about another site', {}, WORDS.replace('forms.example.com', 'other.example.com')],
    ['taken back', {}, `Open ${FORM} and fill in the name. Do not submit the form.`]
  ])('asks when the same words are %s', async (_name, from, words) => {
    bench.handOut(words, from)
    bench.setAnswer('rejected')
    expect(await bench.tool(engine, 'browser_click', { ref: 'e1' })).toMatchObject({ ran: false })
    expect(clicked).toEqual([])
    expect(bench.sheets).toHaveLength(1)
  })

  it('runs something for the owner to decide only after their yes', async () => {
    await writeFile(join(bench.shared, 'theirs.txt'), 'unknown author')
    bench.setAnswer('rejected')
    expect((await bench.run(engine, `rm "${bench.shared}/theirs.txt"`)).ran).toBe(false)
    expect(existsSync(join(bench.shared, 'theirs.txt'))).toBe(true)
    bench.setAnswer('approved')
    expect((await bench.run(engine, `rm "${bench.shared}/theirs.txt"`)).ran).toBe(true)
    expect(existsSync(join(bench.shared, 'theirs.txt'))).toBe(false)
    expect(bench.sheets).toHaveLength(2)
  })
})

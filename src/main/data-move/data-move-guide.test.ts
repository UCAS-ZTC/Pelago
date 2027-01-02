// What the owner sees and what each click leads to; once with the real thread on a real company.
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { buildDataMoveCli } from '../../../config/scripts/data-move/build-data-move-cli.mjs'
import type { DataMoveAct, DataMoveView } from '../../shared/app-lifecycle/data-move-view'
import { putOffWords } from '../../shared/ztc-bots/pelago-data-move-words'
import {
  _resetSecretStoreForTests,
  getSecretStore,
  setSecretStore
} from '../../shared/secure-storage/secret-store'
import {
  readBotToolCredential,
  useBotToolCredentialsRoot as keepToolKeysIn
} from '../bots/bot-tool-credentials'
import { buildCompany, sealingStore, secretOf } from './data-move-company.test-fixture'
import type { DataMoveProgress } from './data-move-control'
import { guideDataMove, type DataMoveGuidePorts } from './data-move-guide'
import { dataMovePlan, type DataMovePlan } from './data-move-plan'
import { startDataMoveThread, type DataMoveResult } from './data-move-worker'

const words: DataMoveGuidePorts['words'] = {
  lang: 'en',
  t: (_key, fallback, values) =>
    fallback.replace(/\{\{(\w+)\}\}/g, (_match, name: string) => String(values?.[name]))
}
const COUNT = {
  files: 10,
  bytes: 2_000_000_000,
  needed: 1,
  free: 2,
  enough: true,
  withoutDownloads: false
}

/** Answers each screen by its title; a screen without an answer waits for nobody. */
function owner(answers: Record<string, DataMoveAct | DataMoveAct[] | null>) {
  const seen: DataMoveView[] = []
  const listeners = new Set<(act: DataMoveAct) => void>()
  let latest: DataMoveView | null = null
  const answerFor = (title: string): DataMoveAct | null => {
    const answer = answers[title]
    return Array.isArray(answer) ? (answer.shift() ?? null) : (answer ?? null)
  }
  return {
    seen,
    titles: () => [...new Set(seen.map((view) => view.title))],
    click: (act: DataMoveAct) => listeners.forEach((listener) => listener(act)),
    ports: {
      show: (view: DataMoveView) => {
        latest = view
        seen.push(view)
      },
      nextAct: async () => answerFor(latest?.title ?? ''),
      onAct: (listener: (act: DataMoveAct) => void) => {
        listeners.add(listener)
        return () => void listeners.delete(listener)
      }
    }
  }
}

const portsWith = (
  over: Partial<DataMoveGuidePorts>,
  results: DataMoveResult[]
): DataMoveGuidePorts => ({
  words,
  standing: 'move',
  show: () => {},
  nextAct: async () => null,
  onAct: () => () => {},
  terminals: async () => 'none',
  endTerminals: async () => {},
  work: () => ({
    result: Promise.resolve(results.shift()!),
    hold: () => {},
    goOn: () => {},
    later: () => {}
  }),
  now: () => 0,
  ...over
})

const OFFER = 'Move the company data to a new folder'
const PUT_OFF = 'The move is postponed'

describe('the way through the window', () => {
  it('"later" on the offer changes nothing and starts Pelago with the old folder', async () => {
    const me = owner({ [OFFER]: 'later' })
    expect(await guideDataMove(portsWith(me.ports, [{ kind: 'counted', count: COUNT }]))).toBe(
      'old'
    )
    expect(me.seen.at(-1)).toMatchObject({
      facts: [
        { label: 'Size', value: '1.86 GB' },
        { label: 'Time', value: 'less than 1 minute' }
      ]
    })
  })

  it('a full disk is said with the missing space, and "try again" goes on without a question', async () => {
    const me = owner({ [OFFER]: 'start', [PUT_OFF]: ['retry', 'open'] })
    const full = { ...COUNT, enough: false, needed: 5_000_000_000, free: 1_000_000_000 }
    const end = await guideDataMove(
      portsWith(me.ports, [
        { kind: 'counted', count: full },
        { kind: 'put-off', reason: 'target-exists', detail: null }
      ])
    )
    expect(end).toBe('old')
    const said = me.seen.filter((view) => view.title === PUT_OFF)
    expect(said[0].facts).toEqual([{ label: 'Missing space', value: '3.73 GB' }])
    expect(said[1].text).toContain('Rename that folder')
  })

  it('open terminals are closed only with the owner; an idle program behind them goes quietly', async () => {
    const closed: string[] = []
    const run = (terminals: 'idle' | 'open', answer: DataMoveAct) => {
      const me = owner({ [OFFER]: 'start', 'Terminals are still open': answer, [PUT_OFF]: 'open' })
      return guideDataMove(
        portsWith(
          {
            ...me.ports,
            terminals: async () => terminals,
            endTerminals: async () => void closed.push(terminals)
          },
          [
            { kind: 'counted', count: COUNT },
            { kind: 'put-off', reason: 'failed', detail: null }
          ]
        )
      )
    }
    await run('open', 'later')
    expect(closed).toEqual([])
    await run('open', 'end-terminals')
    await run('idle', 'later')
    expect(closed).toEqual(['open', 'idle'])
  })

  it('data of Orca: a question first, and "start empty" copies nothing', async () => {
    const me = owner({ 'Take over a copy of your data from Orca?': 'start-empty' })
    expect(await guideDataMove(portsWith({ ...me.ports, standing: 'orca-only' }, []))).toBe('empty')
    expect(me.titles()).toHaveLength(1)
  })

  it('the time left comes from the measured speed and not from the time it was held', async () => {
    let now = 0
    let tell: (progress: DataMoveProgress) => void = () => {}
    let finish: (result: DataMoveResult) => void = () => {}
    const me = owner({ [OFFER]: 'start' })
    const at = (bytes: number) =>
      tell({ step: 'copy', files: 1, totalFiles: 9, bytes, totalBytes: 2_000_000_000 })
    const done = guideDataMove(
      portsWith(
        {
          ...me.ports,
          now: () => now,
          work: ({ work, onProgress }) => {
            tell = onProgress
            return {
              result:
                work === 'count'
                  ? Promise.resolve({ kind: 'counted', count: COUNT })
                  : new Promise((resolve) => (finish = resolve)),
              hold: () => {},
              goOn: () => {},
              later: () => {}
            }
          }
        },
        []
      )
    )
    await expect.poll(() => me.titles()).toContain('Moving the company data')
    at(0)
    now = 10_000
    at(100_000_000)
    expect(me.seen.at(-1)?.progress).not.toContain('minute')
    me.click('hold')
    expect(me.seen.at(-1)).toMatchObject({
      title: 'The move is paused',
      buttons: [{ act: 'go-on' }, { act: 'later' }]
    })
    now = 1_000_000
    me.click('go-on')
    now = 1_010_000
    at(500_000_000)
    // 500 MB in 20 s, 1,500 MB left.
    expect(me.seen.at(-1)).toMatchObject({ percent: 25 })
    expect(me.seen.at(-1)?.progress).toContain('about 1 min')
    tell({ step: 'switch', files: 0, totalFiles: 0, bytes: 0, totalBytes: 0 })
    expect(me.seen.at(-1)?.buttons).toEqual([])
    finish({ kind: 'put-off', reason: 'later', detail: null })
    expect(await done).toBe('old')
  })

  it('says no technical word', () => {
    for (const reason of [
      'copy-differs',
      'keeps-changing',
      'keys-do-not-open',
      'failed'
    ] as const) {
      expect(putOffWords(words.t, reason)).not.toMatch(
        /hash|sql|database|journal|rename\(|errno|WAL/i
      )
    }
  })
})

describe('with the real thread', () => {
  let root = ''
  let entry = ''
  beforeEach(async () => {
    root = mkdtempSync(join(tmpdir(), 'pelago-move-thread-'))
    entry = await buildDataMoveCli(join(root, 'worker.mjs'), 'data-move-worker-entry.ts')
    setSecretStore(sealingStore())
  })
  afterEach(() => {
    rmSync(root, { recursive: true, force: true })
    _resetSecretStoreForTests()
  })
  const realWork =
    (
      plan: DataMovePlan,
      decrypt = (sealed: Buffer): unknown => getSecretStore().decryptString(sealed)
    ) =>
    (options: Parameters<DataMoveGuidePorts['work']>[0]) =>
      startDataMoveThread({ ...options, plan, entry, openSealed: decrypt })

  it('moves a company, and its tools keep their keys', async () => {
    const company = await buildCompany(root, 'two')
    const me = owner({ [OFFER]: 'start' })
    const end = await guideDataMove(
      portsWith({ ...me.ports, now: Date.now, work: realWork(dataMovePlan(company)) }, [])
    )
    expect(end).toBe('moved')
    expect(me.seen.at(-1)?.facts).toContainEqual({ label: 'Employees and groups', value: '2' })
    keepToolKeysIn(join(company.toHome, 'bot-tool-credentials'))
    const key = readBotToolCredential(join(company.toHome, 'bots', 'lin'), 'one')
    keepToolKeysIn(null)
    expect(key?.headers.Authorization).toBe(secretOf('lin'))
  })

  it('a key that does not open stops it before the copy, and the reason is kept', async () => {
    const company = await buildCompany(root, 'two')
    const me = owner({ [OFFER]: 'start', [PUT_OFF]: 'open' })
    const closedStore = () => {
      throw new Error('sealed on another computer')
    }
    const end = await guideDataMove(
      portsWith({ ...me.ports, work: realWork(dataMovePlan(company), closedStore) }, [])
    )
    expect(end).toBe('old')
    expect(me.seen.at(-1)?.text).toContain('saved passwords')
    expect(existsSync(join(`${company.toHome}.moving`, 'bots'))).toBe(false)
    expect(existsSync(join(`${company.toData}.moving`, 'data-move', 'put-off.json'))).toBe(true)
  })
})

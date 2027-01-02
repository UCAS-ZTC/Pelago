// The form without a window answers with the main button and writes down what it would have shown.
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { dataMoveWithoutWindow, isAnyStart, isWithoutWindow, pointToStopAt } from './data-move-no-window'
import { backDoneView, offerView, terminalsView } from './data-move-words'

const words = { lang: 'en', t: (_key: string, fallback: string) => fallback }

it('says yes to the move and to closing terminals, and writes each screen once', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'no-window-'))
  const log = join(folder, 'log.jsonl')
  const window = dataMoveWithoutWindow(log)
  const count = { files: 1, bytes: 1, needed: 1, free: 2, enough: true, withoutDownloads: false }
  for (const [view, act] of [
    [offerView(words, count), 'start'],
    [terminalsView(words), 'end-terminals'],
    [backDoneView(words), 'close']
  ] as const) {
    window.show(view)
    window.show(view)
    expect(await window.nextAct()).toBe(act)
  }
  expect(readFileSync(log, 'utf8').trim().split('\n')).toHaveLength(3)
  rmSync(folder, { recursive: true })
})

it('is never on by itself', () => {
  expect(isAnyStart({})).toBe(false)
  expect(isWithoutWindow({ PELAGO_DATA_MOVE_ANY_START: '1' })).toBe(false)
  expect(isWithoutWindow({ PELAGO_DATA_MOVE_ANY_START: 'auto' })).toBe(true)
  // A stop point without the form for tests would end the move of an owner.
  expect(pointToStopAt({ PELAGO_DATA_MOVE_STOP_AT: 'rename-1' })).toBeNull()
  expect(
    pointToStopAt({ PELAGO_DATA_MOVE_ANY_START: 'auto', PELAGO_DATA_MOVE_STOP_AT: 'rename-1' })
  ).toBe('rename-1')
})

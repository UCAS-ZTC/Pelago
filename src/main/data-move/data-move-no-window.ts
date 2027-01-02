// For tests of the real app on a machine without somebody at the screen: every question is answered with
// its main button, and what the window would have shown goes into a file.
import { appendFileSync } from 'node:fs'
import type { DataMoveView } from '../../shared/app-lifecycle/data-move-view'
import type { DataMoveWindow } from './data-move-window'

export const PELAGO_DATA_MOVE_ANY_START_ENV = 'PELAGO_DATA_MOVE_ANY_START'
const LOG_ENV = 'PELAGO_DATA_MOVE_LOG'
const STOP_AT_ENV = 'PELAGO_DATA_MOVE_STOP_AT'

/** `1` lets a build that is not installed, or one with its own profile folder, go through the move. */
export const isAnyStart = (env: NodeJS.ProcessEnv = process.env): boolean =>
  ['1', 'auto'].includes(env[PELAGO_DATA_MOVE_ANY_START_ENV] ?? '')

/** `auto` does the same without a window, also for a start in the background. */
export const isWithoutWindow = (env: NodeJS.ProcessEnv = process.env): boolean =>
  env[PELAGO_DATA_MOVE_ANY_START_ENV] === 'auto'

/** Ends the process hard at this point, as a power cut would. Only without a window, so never for an owner. */
export const pointToStopAt = (env: NodeJS.ProcessEnv = process.env): string | null =>
  (isWithoutWindow(env) && env[STOP_AT_ENV]) || null

export function dataMoveWithoutWindow(
  log: string | undefined = process.env[LOG_ENV]
): DataMoveWindow {
  let latest: DataMoveView | null = null
  let told = ''
  return {
    show: (view) => {
      latest = view
      const line = JSON.stringify({ title: view.title, text: view.text, facts: view.facts })
      if (log && line !== told) {
        told = line
        appendFileSync(log, `${line}\n`)
      }
    },
    nextAct: async () => latest?.buttons[0]?.act ?? null,
    onAct: () => () => {},
    focus: () => {},
    close: () => {}
  }
}

// Every sentence of the small window. No technical word: the reader runs a company, not a computer.
import type { DataMoveAct, DataMoveView } from '../../shared/app-lifecycle/data-move-view'
import { formatBytes } from '../../shared/text/format-bytes'
import { putOffWords, type DataMoveTranslate } from '../../shared/ztc-bots/pelago-data-move-words'
import type { DataMoveProgress } from './data-move-control'
import type { DataMovePutOffReason } from './data-move-put-off'
import type { DataMoveReport } from './data-move-report'
import type { DataMoveCounted } from './data-move-worker-protocol'

export type DataMoveWordsPort = { lang: string; t: DataMoveTranslate }

const MINUTE = 60

/** Slow enough for an older disk: the real speed is measured while copying. */
export const guessedSeconds = (count: Pick<DataMoveCounted, 'files' | 'bytes'>): number =>
  count.bytes / (80 * 1024 * 1024) + count.files / 300

const minutes = ({ t }: DataMoveWordsPort, seconds: number): string =>
  seconds < MINUTE
    ? t('dataMove.time.underOne', 'less than 1 minute')
    : t('dataMove.time.minutes', 'about {{count}} min', { count: Math.ceil(seconds / MINUTE) })

const button = ({ t }: DataMoveWordsPort, act: DataMoveAct): DataMoveView['buttons'][number] => ({
  act,
  label: {
    start: () => t('dataMove.button.start', 'Start'),
    later: () => t('dataMove.button.later', 'Later'),
    hold: () => t('dataMove.button.hold', 'Pause'),
    'go-on': () => t('dataMove.button.goOn', 'Continue'),
    'end-terminals': () => t('dataMove.button.endTerminals', 'Close terminals and continue'),
    'take-orca': () => t('dataMove.button.takeOrca', 'Copy the data'),
    'start-empty': () => t('dataMove.button.startEmpty', 'Start empty'),
    retry: () => t('dataMove.button.retry', 'Try again'),
    open: () => t('dataMove.button.open', 'Open Pelago'),
    close: () => t('dataMove.button.close', 'Close')
  }[act]()
})

const view = (
  port: DataMoveWordsPort,
  words: Pick<DataMoveView, 'title' | 'text'> & Partial<DataMoveView>,
  acts: DataMoveAct[]
): DataMoveView => ({
  lang: port.lang,
  facts: [],
  ...words,
  buttons: acts.map((act) => button(port, act))
})

export const countingView = (port: DataMoveWordsPort): DataMoveView =>
  view(
    port,
    {
      title: port.t('dataMove.count.title', 'Counting your company data'),
      text: port.t('dataMove.count.text', 'Nothing is changed yet.'),
      percent: null
    },
    ['later']
  )

export const offerView = (port: DataMoveWordsPort, count: DataMoveCounted): DataMoveView =>
  view(
    port,
    {
      title: port.t('dataMove.offer.title', 'Move the company data to a new folder'),
      text: port.t(
        'dataMove.offer.text',
        'Pelago copies all data, checks the copy and then uses it. The old folder stays as a backup.'
      ),
      facts: [
        { label: port.t('dataMove.fact.size', 'Size'), value: formatBytes(count.bytes) },
        {
          label: port.t('dataMove.fact.time', 'Time'),
          value: minutes(port, guessedSeconds(count))
        }
      ]
    },
    ['start', 'later']
  )

export const terminalsView = (port: DataMoveWordsPort): DataMoveView =>
  view(
    port,
    {
      title: port.t('dataMove.terminals.title', 'Terminals are still open'),
      text: port.t(
        'dataMove.terminals.text',
        'Programs in them can still write into the old folder. They must be closed before the move.'
      )
    },
    ['end-terminals', 'later']
  )

/** A value and not a word of ours: every sentence of Pelago that says "Orca" is corrected. */
const OTHER_PROGRAM = { program: 'Orca' }

export const orcaView = (port: DataMoveWordsPort): DataMoveView =>
  view(
    port,
    {
      title: port.t(
        'dataMove.orca.title',
        'Take over a copy of your data from {{program}}?',
        OTHER_PROGRAM
      ),
      text: port.t(
        'dataMove.orca.text',
        'This computer holds data of the program {{program}}. It stays as it is in both cases.',
        OTHER_PROGRAM
      )
    },
    ['take-orca', 'start-empty', 'later']
  )

const stepWords = ({ t }: DataMoveWordsPort, step: DataMoveProgress['step']): string =>
  ({
    count: () => t('dataMove.step.count', 'Counting files'),
    copy: () => t('dataMove.step.copy', 'Copying files'),
    databases: () => t('dataMove.step.databases', 'Checking records'),
    compare: () => t('dataMove.step.compare', 'Comparing with the old folder'),
    switch: () => t('dataMove.step.switch', 'Switching to the new folder'),
    check: () => t('dataMove.step.check', 'Checking the new folder'),
    finish: () => t('dataMove.step.finish', 'Finishing')
  })[step]()

export function workingView(
  port: DataMoveWordsPort,
  progress: DataMoveProgress,
  state: { held: boolean; secondsLeft: number | null }
): DataMoveView {
  const isCopy = progress.step === 'copy' && progress.totalBytes > 0
  const copied = port.t('dataMove.progress.bytes', '{{done}} of {{total}}', {
    done: formatBytes(progress.bytes),
    total: formatBytes(progress.totalBytes)
  })
  const left =
    isCopy && state.secondsLeft !== null && !state.held ? minutes(port, state.secondsLeft) : null
  // Once the folders are being switched there is nothing left to hold or call off.
  const isOpenToStop = ['count', 'copy', 'databases', 'compare'].includes(progress.step)
  return view(
    port,
    {
      title: state.held
        ? port.t('dataMove.working.held', 'The move is paused')
        : port.t('dataMove.working.title', 'Moving the company data'),
      text: stepWords(port, progress.step),
      percent: isCopy ? Math.floor((progress.bytes / progress.totalBytes) * 100) : null,
      ...(isCopy ? { progress: left ? `${copied} \u00b7 ${left}` : copied } : {})
    },
    isOpenToStop ? [state.held ? 'go-on' : 'hold', 'later'] : []
  )
}

export const movedView = (port: DataMoveWordsPort, report: DataMoveReport): DataMoveView =>
  view(
    port,
    {
      title: port.t('dataMove.moved.title', 'The company data has moved'),
      text: port.t(
        'dataMove.moved.text',
        'The old folder is a backup now. Details are in Settings, Storage.'
      ),
      facts: [
        {
          label: port.t('dataMove.fact.employees', 'Employees and groups'),
          value: String(report.employees.length)
        },
        { label: port.t('dataMove.fact.chats', 'Chats'), value: String(report.chats) },
        { label: port.t('dataMove.fact.size', 'Size'), value: formatBytes(report.bytes) }
      ]
    },
    ['open']
  )

export const putOffView = (
  port: DataMoveWordsPort,
  reason: DataMovePutOffReason,
  detail: string | null,
  missingBytes: number | null = null
): DataMoveView =>
  view(
    port,
    {
      title: port.t('dataMove.putOff.title', 'The move is postponed'),
      text: `${putOffWords(port.t, reason)} ${port.t(
        'dataMove.putOff.text',
        'Nothing is lost: Pelago works on with the old folder.'
      )}`,
      facts: [
        ...(missingBytes !== null
          ? [
              {
                label: port.t('dataMove.fact.missing', 'Missing space'),
                value: formatBytes(missingBytes)
              }
            ]
          : []),
        ...(detail && reason === 'file-unreadable'
          ? [{ label: port.t('dataMove.fact.file', 'File'), value: detail }]
          : [])
      ]
    },
    ['open', 'retry']
  )

export const backOfferView = (port: DataMoveWordsPort): DataMoveView =>
  view(
    port,
    {
      title: port.t('dataMove.back.title', 'Prepare for the earlier version'),
      text: port.t(
        'dataMove.back.text',
        'Pelago copies the newest data back into the old folder. What lies there now is kept under another name. Afterwards install the earlier version.'
      )
    },
    ['start', 'later']
  )

export const backDoneView = (port: DataMoveWordsPort): DataMoveView =>
  view(
    port,
    {
      title: port.t('dataMove.back.doneTitle', 'Ready for the earlier version'),
      text: port.t(
        'dataMove.back.doneText',
        'The newest data lies in the old folder. Install the earlier version of Pelago now.'
      )
    },
    ['close']
  )

export const backPutOffView = (
  port: DataMoveWordsPort,
  reason: DataMovePutOffReason,
  detail: string | null
): DataMoveView => ({
  ...putOffView(port, reason, detail),
  title: port.t('dataMove.back.putOffTitle', 'The preparation is postponed'),
  text: `${putOffWords(port.t, reason)} ${port.t(
    'dataMove.back.putOffText',
    'Nothing is lost: Pelago works on with the new folder.'
  )}`
})

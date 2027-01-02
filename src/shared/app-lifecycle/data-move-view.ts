// What the small window of the data move shows. The main process writes every word; the page only draws.

export type DataMoveAct =
  | 'start'
  | 'later'
  | 'hold'
  | 'go-on'
  | 'end-terminals'
  | 'take-orca'
  | 'start-empty'
  | 'retry'
  | 'open'
  | 'close'

export const DATA_MOVE_ACTS: readonly DataMoveAct[] = [
  'start',
  'later',
  'hold',
  'go-on',
  'end-terminals',
  'take-orca',
  'start-empty',
  'retry',
  'open',
  'close'
]

export type DataMoveView = {
  lang: string
  title: string
  /** One or two short sentences. */
  text: string
  /** Names and numbers, one line each. */
  facts: { label: string; value: string }[]
  /** 0 to 100, or null while nothing can be counted. Absent: no bar. */
  percent?: number | null
  /** Under the bar. */
  progress?: string
  /** The first one is the main one. */
  buttons: { act: DataMoveAct; label: string }[]
}

/** The page puts this on `window`; the main process calls it. */
export const DATA_MOVE_SHOW = 'showPelagoDataMove'

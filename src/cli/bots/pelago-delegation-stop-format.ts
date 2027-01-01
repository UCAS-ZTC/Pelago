// What a stop reached, in the words of the command line.
import {
  OPEN_PARTS_CHOICES,
  type MatterStopItem,
  type MatterStopResult,
  type OpenPartsChoice
} from '../../shared/ztc-bots/pelago-matter-stop-contract'
import { getOptionalStringFlag } from '../arguments/flags'
import { RuntimeClientError } from '../runtime/connection/types'

const nameOf = ({ kind, title, who }: MatterStopItem): string =>
  title ? `${kind} "${title}"${who ? ` (${who})` : ''}` : `${kind}s (could not be read)`

export function formatStopLines(stop: MatterStopResult | undefined): string {
  const lines = [
    ...(stop?.stopped.length ? [`Stopped with it: ${stop.stopped.map(nameOf).join('; ')}.`] : []),
    ...(stop?.stillRunning.length ? [`STILL RUNNING: ${stop.stillRunning.map(nameOf).join('; ')}.`] : []),
    ...(stop?.cannotTakeBack.length
      ? [`Already done and not taken back: ${stop.cannotTakeBack.map(({ kind, target }) => `${kind} ${target}`).join('; ')}.`]
      : [])
  ]
  return lines.length > 0 ? `\n${lines.join('\n')}` : ''
}

export function parseOpenPartsFlag(
  flags: Parameters<typeof getOptionalStringFlag>[0]
): { openParts?: OpenPartsChoice } {
  const raw = getOptionalStringFlag(flags, 'open-parts')?.trim()
  const choice = OPEN_PARTS_CHOICES.find((entry) => entry === raw)
  if (raw !== undefined && !choice) {
    throw new RuntimeClientError('invalid_argument', '--open-parts must be "stop" or "keep".')
  }
  return choice ? { openParts: choice } : {}
}

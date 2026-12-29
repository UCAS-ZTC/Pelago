// Runs one command on a signed-in server and brings back what it printed.
import type { Client, ClientChannel } from 'ssh2'
import { PelagoComputerError } from './pelago-computer-sign-in'

/** Kept of each stream from its start and from its end; what lies between is dropped while it runs. */
const KEPT_BYTES = 64 * 1024
/** A program left in the background holds the output open after the command itself has ended. */
const AFTER_EXIT_MS = 1_500
const AFTER_TERM_MS = 1_500

export type ComputerOutput = { head: string; tail: string; dropped: number }

export type ComputerRun = {
  ended: 'done' | 'timed_out' | 'stopped' | 'lost'
  exitCode: number | null
  /** `KILL`, ... when a signal ended it. */
  endedBy: string | null
  output: ComputerOutput
  errors: ComputerOutput
}

class KeptOutput {
  private head: Buffer[] = []
  private headBytes = 0
  private tail = Buffer.alloc(0)
  private dropped = 0

  add(chunk: Buffer): void {
    const room = KEPT_BYTES - this.headBytes
    if (room > 0) {
      const part = chunk.subarray(0, room)
      this.head.push(part)
      this.headBytes += part.length
    }
    if (chunk.length > room) {
      const joined = Buffer.concat([this.tail, chunk.subarray(Math.max(0, room))])
      const over = Math.max(0, joined.length - KEPT_BYTES)
      this.dropped += over
      this.tail = joined.subarray(over)
    }
  }

  read(): ComputerOutput {
    const head = Buffer.concat(this.head)
    return this.dropped === 0
      ? { head: Buffer.concat([head, this.tail]).toString('utf8'), tail: '', dropped: 0 }
      : { head: head.toString('utf8'), tail: this.tail.toString('utf8'), dropped: this.dropped }
  }
}

export const quoted = (text: string): string => `'${text.replaceAll("'", `'\\''`)}'`

/** `~` is only a home folder outside quotes. */
const quotedFolder = (folder: string): string =>
  folder === '~' ? '~' : folder.startsWith('~/') ? `~/${quoted(folder.slice(2))}` : quoted(folder)

export function commandInFolder(command: string, folder?: string): string {
  return folder ? `cd ${quotedFolder(folder)} || exit 1\n${command}` : command
}

function openChannel(client: Client, command: string): Promise<ClientChannel> {
  return new Promise((resolve, reject) => {
    const lost = (): void => reject(new PelagoComputerError('lost'))
    client.once('close', lost)
    try {
      client.exec(command, (error, channel) => {
        client.off('close', lost)
        if (error) {
          reject(error)
        } else {
          resolve(channel)
        }
      })
    } catch {
      client.off('close', lost)
      lost()
    }
  })
}

export async function runOnComputer(
  client: Client,
  input: { command: string; folder?: string; input?: string; timeoutMs: number; signal: AbortSignal }
): Promise<ComputerRun> {
  const channel = await openChannel(client, commandInFolder(input.command, input.folder))
  const output = new KeptOutput()
  const errors = new KeptOutput()
  return new Promise((resolve) => {
    let exitCode: number | null = null
    let endedBy: string | null = null
    let hasExited = false
    let cause: ComputerRun['ended'] | null = null
    const timers: NodeJS.Timeout[] = []
    const later = (ms: number, act: () => void): void => {
      timers.push(setTimeout(act, ms))
    }
    const settle = (): void => {
      timers.forEach(clearTimeout)
      input.signal.removeEventListener('abort', onStop)
      channel.close()
      resolve({
        ended: cause ?? (hasExited ? 'done' : 'lost'),
        exitCode,
        endedBy,
        output: output.read(),
        errors: errors.read()
      })
    }
    const signalIt = (name: string): void => {
      try {
        channel.signal(name)
      } catch {
        // The channel is gone already.
      }
    }
    const end = (why: 'timed_out' | 'stopped'): void => {
      if (cause !== null || hasExited) {
        return
      }
      cause = why
      signalIt('TERM')
      later(AFTER_TERM_MS, () => {
        signalIt('KILL')
        settle()
      })
    }
    const onStop = (): void => end('stopped')
    channel.on('data', (chunk: Buffer) => output.add(chunk))
    channel.stderr.on('data', (chunk: Buffer) => errors.add(chunk))
    channel.on('error', () => undefined)
    channel.on('exit', (code: number | null, signalName?: string) => {
      hasExited = true
      exitCode = code
      endedBy = signalName ?? null
      later(AFTER_EXIT_MS, settle)
    })
    channel.on('close', settle)
    later(input.timeoutMs, () => end('timed_out'))
    input.signal.addEventListener('abort', onStop, { once: true })
    if (input.signal.aborted) {
      onStop()
    }
    // Always ended, so a program that waits for input does not hang until the time is up.
    channel.end(input.input ?? '')
  })
}

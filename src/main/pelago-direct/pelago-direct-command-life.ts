// Signs of life of a command that runs without a time limit: what it wrote, and the processor time of it and everything
// it started. Only a command that shows neither for a very long time is taken for one that hangs.
import { runProcess, spawnProcess } from '@orca/process-host'
import type { ProcessSpec } from '@orca/process-host/process-spec'
import { sampleWindowsProcesses } from '../memory/windows-process-resource-collector'
import { decodeWindowsShellOutput } from '../windows/windows-shell-output-decoding'
import { stripLeadingUtf8ContinuationBytes } from './pelago-direct-shell-helpers'
import { collectSubtree } from '../memory/process-index'

/** Filled in by who starts the command; without a pid nothing can be told. */
export type CommandLife = { pid: number | null; writes: number; tail: Buffer }

const MAX_TAIL_BYTES = 8 * 1024

export const newCommandLife = (): CommandLife => ({ pid: null, writes: 0, tail: Buffer.alloc(0) })

/** The last it wrote, as far as it can be read already. */
export const lastOutput = ({ tail }: CommandLife): string =>
  decodeWindowsShellOutput(stripLeadingUtf8ContinuationBytes(tail, tail.length >= MAX_TAIL_BYTES))

/** Starts the command on this thread, as the process host does on Windows anyway, and watches it. */
export function watchedLaunch(life: CommandLife | undefined): Pick<ProcessSpec, 'launch'> {
  if (!life) {
    return {}
  }
  return {
    launch: ({ launch: _launch, ...spec }) => {
      const child = spawnProcess(spec)
      life.pid = child.pid ?? null
      const wrote = (chunk: Buffer | string): void => {
        life.writes += 1
        life.tail = Buffer.concat([life.tail, Buffer.from(chunk)]).subarray(-MAX_TAIL_BYTES)
      }
      child.stdout?.on('data', wrote)
      child.stderr?.on('data', wrote)
      return { child, withdrawPendingLaunch: () => {} }
    }
  }
}

export const DIRECT_SHELL_DEFAULT_TIMEOUT_MS = 30_000
export const DIRECT_SHELL_MAX_TIMEOUT_MS = 300_000

/** `timeout_ms` as it is kept to. */
export function shellWaitMs(asked: number | null | undefined): number {
  const given = Number.isFinite(asked ?? Number.NaN) ? Math.floor(asked!) : DIRECT_SHELL_DEFAULT_TIMEOUT_MS
  return Math.max(500, Math.min(given, DIRECT_SHELL_MAX_TIMEOUT_MS))
}

/** An employee looks after what it left running with its shell tool; no approval is needed for that. */
export const lookWords = (jobId: string): string =>
  `To see how far it is, run \`background look ${jobId}\`; to end it, \`background end ${jobId}\`.`

/** What the employee reads when the wait is over and the command is not. */
export const runsOnWords = (waitedMs: number, jobId: string): string =>
  `Not finished after ${Math.round(waitedMs / 1000)} s. It was not ended: it runs on in the background (${jobId}), and its outcome comes into this chat by itself. ${lookWords(jobId)} Do not start it again and do not wait with sleep commands. Go on with what does not need it. If nothing is left, say in one sentence what you wait for and end your turn: the work counts as unfinished until the outcome is there.`

type Row = { pid: number; ppid: number; time: string }

async function processTimes(): Promise<Row[]> {
  if (process.platform === 'win32') {
    const sample = await sampleWindowsProcesses()
    return (sample?.rows ?? []).map(({ pid, ppid }) => ({ pid, ppid, time: String(sample!.cpuByPid.get(pid)?.cpuTicks) }))
  }
  const { stdout, code } = await runProcess({ program: 'ps', args: ['-eo', 'pid=,ppid=,time='], timeoutMs: 5_000, maxOutputBytes: 10 * 1024 * 1024 })
  return code === 0
    ? stdout.trim().split('\n').map((line) => {
        const [pid, ppid, time = ''] = line.trim().split(/\s+/)
        return { pid: Number(pid), ppid: Number(ppid), time }
      })
    : []
}

/** Changes whenever the command did anything; null when that cannot be told. */
export async function signOfLife({ pid, writes }: CommandLife): Promise<string | null> {
  const rows = pid === null ? [] : await processTimes().catch(() => [])
  const byPid = new Map(rows.map((row) => [row.pid, { ...row, cpu: 0, memory: 0 }]))
  const childrenOf = new Map<number, number[]>()
  rows.forEach((row) => childrenOf.set(row.ppid, [...(childrenOf.get(row.ppid) ?? []), row.pid]))
  const tree = pid === null ? [] : collectSubtree({ byPid, childrenOf }, pid)
  return tree.length === 0
    ? null
    : [writes, ...tree.sort((a, b) => a - b).map((id) => `${id}:${byPid.get(id)?.time}`)].join(' ')
}

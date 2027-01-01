// Starts a chat's tool servers without holding its turn up: the turn waits a moment, whatever is not ready then goes on
// starting by itself and joins when it is. One that is on its way is never started a second time.
import type { BotToolServer } from '../../shared/bot-tools'
import { PrioritySemaphore } from '../../shared/concurrency/priority-semaphore'
import { companyToolStates } from '../bots/pelago-company-tools/pelago-company-tool-state'
import type { PelagoDirectMcpLaunchSnapshot } from './pelago-direct-mcp-registry'
import { connectDirectMcpServerBatch } from './pelago-direct-mcp-status'

/** Long enough for what is installed or answers over the network, short enough not to be noticed. */
export const TURN_WAIT_MS = 3_000
/** For one that failed last time: enough for an address that answers again, not a wait for a program. */
export const FAILED_WAIT_MS = 500
/** For a tool the employee asked for by name. */
export const WANTED_WAIT_MS = 20_000
const MAX_CONCURRENT_STARTS = 6

type BatchInput = Parameters<typeof connectDirectMcpServerBatch>[0]
export type StartInput = Omit<BatchInput, 'servers' | 'signal'>

type Pending = {
  digest: string
  serverId: string | null
  controller: AbortController
  done: Promise<void>
  isKnownAsStarting: boolean
  /** It failed last time. Until it is there, that is what everybody reads of it. */
  isRetry: boolean
}
/** A program that does not end at once does not hold up the end of the chat. */
const STOP_WAIT_MS = 2_500

const digestOf = (snapshot: PelagoDirectMcpLaunchSnapshot, name: string): string =>
  Object.hasOwn(snapshot.digests, name) ? snapshot.digests[name]! : ''

/** After `ms`, or as soon as `signal` ends. */
function pause(ms: number, signal?: AbortSignal): { over: Promise<void>; clear: () => void } {
  const { promise, resolve } = Promise.withResolvers<void>()
  const timer = setTimeout(resolve, ms)
  timer.unref?.()
  signal?.addEventListener('abort', () => resolve(), { once: true })
  if (signal?.aborted) {
    resolve()
  }
  return { over: promise, clear: () => clearTimeout(timer) }
}

export class DirectMcpStarts {
  private readonly pending = new Map<string, Pending>()
  private readonly slots = new PrioritySemaphore(MAX_CONCURRENT_STARTS)

  /** `joined`: a server is there that no turn waited for any more. */
  constructor(private readonly joined: (name: string) => void) {}

  get names(): string[] {
    return [...this.pending.keys()]
  }

  /** Begins what is not on its way yet, and says what that was. */
  begin(servers: readonly BotToolServer[], input: StartInput, failedLast: ReadonlySet<string>): string[] {
    const begun: string[] = []
    for (const server of servers) {
      const digest = digestOf(input.snapshot, server.name)
      const running = this.pending.get(server.name)
      if (running?.digest === digest) {
        continue
      }
      running?.controller.abort(new Error('Aborted: its settings changed.'))
      const controller = new AbortController()
      const start: Pending = {
        digest,
        serverId: input.snapshot.serverIds?.get(server.name) ?? null,
        controller,
        done: this.run(server, input, controller.signal),
        isKnownAsStarting: false,
        isRetry: failedLast.has(server.name)
      }
      this.pending.set(server.name, start)
      begun.push(server.name)
      void start.done.then(() => {
        if (this.pending.get(server.name) === start) {
          this.pending.delete(server.name)
        }
      })
    }
    return begun
  }

  private async run(server: BotToolServer, input: StartInput, signal: AbortSignal): Promise<void> {
    try {
      const release = await this.slots.acquire(0, signal)
      try {
        await connectDirectMcpServerBatch({ ...input, servers: [server], signal })
      } finally {
        release()
      }
    } catch {
      // Stopped before it had its turn.
    }
    if (!signal.aborted && input.handles.has(server.name)) {
      this.joined(server.name)
    }
  }

  /** Until all of `names` are there or have failed, at most `ms`; what is still on its way then counts as starting. */
  async settled(names: readonly string[], ms: number, signal?: AbortSignal): Promise<void> {
    const waited = names.flatMap((name) => this.pending.get(name) ?? [])
    if (waited.length === 0) {
      return
    }
    const limit = pause(ms, signal)
    await Promise.race([Promise.all(waited.map(({ done }) => done)), limit.over])
    limit.clear()
    for (const start of waited) {
      if ([...this.pending.values()].includes(start)) {
        this.markStarting(start)
      }
    }
  }

  /** For everybody who asks how the tool is doing. */
  private markStarting(start: Pending): void {
    if (start.serverId === null || start.isKnownAsStarting || start.isRetry) {
      return
    }
    start.isKnownAsStarting = true
    const tool = { kind: 'tool_server' as const, id: start.serverId }
    companyToolStates().setStarting(tool, true)
    void start.done.then(() => companyToolStates().setStarting(tool, false))
  }

  has(name: string): boolean {
    return this.pending.has(name)
  }

  /** On its way, and nothing speaks against it. */
  isStarting(name: string): boolean {
    return this.pending.get(name)?.isRetry === false
  }

  /** The servers may not be used any more, or the chat is over. */
  async stop(names: readonly string[] = this.names): Promise<void> {
    const stopped = names.flatMap((name) => this.pending.get(name) ?? [])
    for (const { controller } of stopped) {
      controller.abort(new Error('Aborted: no longer wanted.'))
    }
    const limit = pause(STOP_WAIT_MS)
    await Promise.race([Promise.all(stopped.map(({ done }) => done)), limit.over])
    limit.clear()
  }
}

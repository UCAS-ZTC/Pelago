// Which of an employee's tool servers are there, on their way or missing, and why. The chat is told only when the
// employee wanted one that is missing, or when one it used stopped working.
import type { BotToolServer } from '../../shared/bot-tools'
import type { PelagoToolReach } from '../../shared/ztc-bots/pelago-tool-reach'
import { tellChatAboutTool, type MissingTool } from '../bots/pelago-company-tools/pelago-tool-chat-notice'
import { companyToolStates, type CompanyToolReach } from '../bots/pelago-company-tools/pelago-company-tool-state'
import { ownToolId } from '../bots/pelago-company-tools/pelago-company-tool-use'
import type { PelagoDirectMcpServerHandle } from './pelago-direct-mcp-client'
import type { PelagoDirectMcpLaunchSnapshot } from './pelago-direct-mcp-registry'
import {
  DirectMcpStarts,
  FAILED_WAIT_MS,
  TURN_WAIT_MS,
  WANTED_WAIT_MS,
  type StartInput
} from './pelago-direct-mcp-starts'
import type { DirectMcpFailure } from './pelago-direct-mcp-status'

/** One that failed a moment ago is not started again for the same question. */
const ASK_AGAIN_MS = 5_000

export type DirectMcpPresencePorts = {
  tellChat?: typeof tellChatAboutTool
  turnWaitMs?: number
  wantedWaitMs?: number
}

type Known = { snapshot: PelagoDirectMcpLaunchSnapshot; input: StartInput }

export class DirectMcpPresence {
  readonly lastFailedErrors = new Map<string, string>()
  readonly lastProblems = new Map<string, DirectMcpFailure>()
  private readonly starts: DirectMcpStarts
  private readonly startedAt = new Map<string, number>()
  /** Servers of which this chat has used a tool. */
  private readonly used = new Set<string>()
  private known: Known | null = null

  constructor(
    private readonly handles: ReadonlyMap<string, PelagoDirectMcpServerHandle>,
    joined: (name: string) => void,
    private readonly ports: DirectMcpPresencePorts = {}
  ) {
    this.starts = new DirectMcpStarts(joined)
  }

  /** Starts what is missing and waits a moment, once for each start: what is on its way since an earlier turn holds no
   *  other one up, and one that failed last time hardly this one. One nobody could reach for a week is left alone
   *  until it is wanted. */
  async startForTurn(input: StartInput, signal?: AbortSignal): Promise<void> {
    const { snapshot } = input
    this.known = { snapshot, input }
    await this.starts.stop(this.starts.names.filter((name) => !snapshot.servers.some((server) => server.name === name)))
    const missing = snapshot.servers.filter((server) => !this.isThere(server.name))
    const reach = await this.reachOf(missing)
    const wanted = missing.filter((_server, index) => !reach[index]?.isLeftAlone)
    const failedLast = new Set(missing.flatMap(({ name }, index) => (reach[index]?.state === 'fails' ? [name] : [])))
    const begun = this.begin(wanted, input, failedLast)
    const turnWaitMs = this.ports.turnWaitMs ?? TURN_WAIT_MS
    await Promise.all([
      this.starts.settled(begun.filter((name) => !failedLast.has(name)), turnWaitMs, signal),
      this.starts.settled(begun.filter((name) => failedLast.has(name)), Math.min(FAILED_WAIT_MS, turnWaitMs), signal)
    ])
  }

  /** Starts one again now, as the owner asked, and waits until it is there or has failed. */
  async restart(server: BotToolServer, input: StartInput, signal?: AbortSignal): Promise<void> {
    this.known = { snapshot: input.snapshot, input }
    await this.starts.stop([server.name])
    this.begin([server], input)
    await this.starts.settled([server.name], this.ports.wantedWaitMs ?? WANTED_WAIT_MS, signal)
  }

  get failed(): string[] {
    return this.missingServers.flatMap(({ name }) => (this.starts.isStarting(name) ? [] : [name]))
  }

  get starting(): string[] {
    return this.missingServers.flatMap(({ name }) => (this.starts.isStarting(name) ? [name] : []))
  }

  /** After the turn's start: one line for each server the chat had used and that is not there any more. */
  async tellStopped(): Promise<void> {
    const lost = this.missingServers.filter(({ name }) => this.used.has(name) && !this.starts.isStarting(name))
    for (const tool of await this.describe(lost)) {
      await this.tell(tool)
    }
  }

  noteUse(name: string): void {
    this.used.add(name)
  }

  missing(): Promise<MissingTool[]> {
    return this.describe(this.missingServers)
  }

  /** The employee wants it now: it is tried again, and if it is still missing the chat is told. Null: it is there. */
  async want(name: string, signal?: AbortSignal): Promise<MissingTool | null> {
    const server = this.missingServers.find((entry) => entry.name === name)
    if (!server || !this.known) {
      return null
    }
    if (!this.starts.has(name) && Date.now() - (this.startedAt.get(name) ?? 0) > ASK_AGAIN_MS) {
      const [reach] = await this.reachOf([server])
      this.begin([server], this.known.input, new Set(reach?.state === 'fails' ? [name] : []))
    }
    await this.starts.settled([name], this.ports.wantedWaitMs ?? WANTED_WAIT_MS, signal)
    if (this.isThere(name) || signal?.aborted) {
      return null
    }
    const [tool] = await this.describe([server])
    if (tool) {
      await this.tell(tool)
    }
    return tool ?? null
  }

  async stop(): Promise<void> {
    this.lastFailedErrors.clear()
    this.lastProblems.clear()
    await this.starts.stop()
  }

  private begin(
    servers: readonly BotToolServer[],
    input: StartInput,
    failedLast: ReadonlySet<string> = new Set()
  ): string[] {
    for (const { name } of servers) {
      if (!this.starts.has(name)) {
        this.startedAt.set(name, Date.now())
      }
    }
    return this.starts.begin(servers, input, failedLast)
  }

  private isThere(name: string): boolean {
    return this.handles.get(name)?.isAlive() === true
  }

  private get missingServers(): BotToolServer[] {
    return this.known?.snapshot.servers.filter((server) => !this.isThere(server.name)) ?? []
  }

  private idOf(name: string): string | null {
    return this.known?.snapshot.serverIds?.get(name) ?? null
  }

  private reachOf(servers: readonly BotToolServer[]): Promise<CompanyToolReach[]> {
    const { input, snapshot } = this.known!
    return companyToolStates().reachOf(
      servers.map(({ name }) => ({
        kind: 'tool_server',
        id: snapshot.serverIds?.get(name) ?? ownToolId(input.latestBot?.id ?? '', name)
      }))
    )
  }

  private async describe(servers: readonly BotToolServer[]): Promise<MissingTool[]> {
    if (servers.length === 0 || !this.known) {
      return []
    }
    const reach = await this.reachOf(servers)
    return servers.map(({ name }, index) => {
      const { okAt, isLeftAlone: _left, ...known } = reach[index]!
      return {
        name,
        title: this.known?.snapshot.serverTitles?.get(name) ?? name,
        serverId: this.idOf(name),
        reach: this.starts.isStarting(name) ? { state: 'starting' } : this.failureOf(name, known),
        okAt
      }
    })
  }

  /** What is kept of the tool says more than this chat's own try, unless that is newer. */
  private failureOf(name: string, known: PelagoToolReach): PelagoToolReach {
    const last = this.lastProblems.get(name)
    const problem = last?.problem ?? known.problem ?? 'other'
    const detail = known.problem === problem ? (known.detail ?? last?.detail) : last?.detail
    const { detail: _kept, ...rest } = known
    return { ...rest, state: 'fails', problem, ...(detail ? { detail } : {}) }
  }

  private async tell(tool: MissingTool): Promise<void> {
    const { input } = this.known ?? {}
    if (input?.sessionId) {
      const chat = { sessionId: input.sessionId, botId: input.latestBot?.id ?? null }
      await (this.ports.tellChat ?? tellChatAboutTool)(chat, tool)
    }
  }
}

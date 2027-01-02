// The runtime's one bots DB worker: started on first use, released when idle. A crash fails the calls
// it caught (items' with items_unavailable); the next call starts a new worker. Bot stores reach their SQL only through it.
import { spawnWorkerThread } from '../../worker-threads/worker-thread-spawn'
import {
  currentWorkerEntryLayout,
  resolveWorkerThreadEntryPath
} from '../../worker-threads/worker-thread-entry-path'
import { WorkerThreadRequestQueue } from '../../worker-threads/worker-thread-request-queue'
import { BotsDbNotAnsweredError } from './bots-db-read-again'
import { HEALTH_CHECK_MAX_MS, healthCheckTimeMs } from './bots-db-health-check-time'
import type {
  WorkerRequestTransport,
  WorkerThreadFactory
} from '../../worker-threads/worker-thread-transport'
import { BOT_ITEM_ERROR_CODES, type BotItemErrorCode } from '../../../shared/bots/bot-items'
import { BotItemError } from '../bot-item-error'
import { BOT_ITEMS_OPS, type BotItemsCallWrap, type BotItemsRemote } from '../bot-items-ops'
import { BOT_WORK_OPS, type BotWorkRemote } from '../bot-work-ops'
import { ZTC_CARDS_OPS, type ZtcCardsRemote } from '../ztc-cards/ztc-cards-ops'
import { ZTC_EVENTS_OPS, type ZtcEventsRemote } from '../ztc-events/ztc-events-ops'
import { PELAGO_ORG_OPS, type PelagoOrgRemote } from '../pelago-org/pelago-org-ops'
import {
  PELAGO_ARTIFACTS_OPS,
  type PelagoArtifactsRemote
} from '../pelago-artifacts/pelago-artifacts-ops'
import {
  PELAGO_PIPELINES_OPS,
  type PelagoPipelinesRemote
} from '../pelago-pipelines/pelago-pipelines-ops'
import { IM_BRIDGE_DB_OPS, type ImBridgeDbRemote } from '../../im-bridge/im-bridge-sqlite-ops'
import type {
  PelagoStorageDiagnosticsSnapshot,
  PelagoStorageReclaimResult
} from '../../../shared/ztc-bots/pelago-storage-reclaim-contract'
import type { PelagoDiscoveredDatabase } from '../../sqlite/pelago-storage-discovery'
import type {
  SqliteDatabaseHealthOutcome,
  SqliteHealthCheckOptions
} from '../../sqlite/pelago-sqlite-health-check'
import type {
  BotsDbStoreName,
  BotsDbWorkerRequest,
  BotsDbWorkerResponse
} from './bots-db-worker-protocol'

const WORKER_ENTRY_FILENAME = 'bots-db-worker-entry.js'
// One call's budget from dispatch: a cold open (migration, WAL) plus a lock wait.
const OPERATION_TIMEOUT_MS = 10_000
const STORAGE_RECLAIM_TIMEOUT_MS = 30_000
const IDLE_TEARDOWN_MS = 60_000
const MAX_QUEUED_CALLS = 500

function spawnBotsDbWorker(): WorkerRequestTransport {
  return spawnWorkerThread(
    resolveWorkerThreadEntryPath(currentWorkerEntryLayout(__dirname), WORKER_ENTRY_FILENAME),
    { name: 'orca-bots-db' }
  )
}

function unavailable(message: string): BotItemError {
  return new BotItemError(
    'items_unavailable',
    `Items didn't answer (${message}). A write may still have landed: repeat it with the same --retry-request.`
  )
}

function isItemErrorCode(code: string | undefined): code is BotItemErrorCode {
  return code === 'invalid_argument' || BOT_ITEM_ERROR_CODES.some((entry) => entry === code)
}

export class BotsDbWorkerClient {
  private readonly queue: WorkerThreadRequestQueue<BotsDbWorkerRequest, BotsDbWorkerResponse>

  constructor(
    factory: WorkerThreadFactory = spawnBotsDbWorker,
    private readonly timeoutMs = OPERATION_TIMEOUT_MS
  ) {
    this.queue = new WorkerThreadRequestQueue({
      factory,
      idleTeardownMs: IDLE_TEARDOWN_MS,
      maxConsecutiveDeaths: 2,
      queueCap: {
        maxQueuedCalls: MAX_QUEUED_CALLS,
        describeFull: (request) => `too many waiting calls, ${request.store}.${request.op} refused`
      },
      // A timed-out transaction can still be inside SQLite; never start a second worker beside it.
      awaitRetirement: true,
      // Plain here: call() gives items' failures their retry advice, and no other store's.
      createUnavailableError: (message) => new Error(message),
      describeTimeout: (ms) => `the bots DB worker timed out after ${ms}ms`,
      describeExit: (code) => `the bots DB worker exited with code ${code}`,
      describeCrashLoop: (lastError) => `the bots DB worker crashed repeatedly: ${lastError}`,
      onUnavailable: (error) => console.warn('[bots] bots DB worker unavailable:', error)
    })
  }

  /** One store call in the worker; a store's refusal comes back as the same error. */
  async call(
    store: BotsDbStoreName,
    path: string,
    op: string,
    args: unknown[],
    timeoutMs = this.timeoutMs
  ): Promise<unknown> {
    let response: BotsDbWorkerResponse
    try {
      response = await this.queue.dispatch((id) => ({ id, store, path, op, args }), timeoutMs)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      if (store !== 'items') {
        // Items' retry advice names an items write; any other store's failure says only what failed.
        throw new BotsDbNotAnsweredError(`The bots DB worker didn't answer ${store}.${op}: ${message}`)
      }
      throw error instanceof BotItemError ? error : unavailable(message)
    }
    if (response.ok) {
      return response.value
    }
    if (store === 'items' && isItemErrorCode(response.code)) {
      throw new BotItemError(response.code, response.error, response.data)
    }
    throw new Error(response.error)
  }

  /** The items store in `path`, every call answered by the worker. */
  items(path: string, around: BotItemsCallWrap = (_op, run) => run()): BotItemsRemote {
    const remote = Object.fromEntries(
      BOT_ITEMS_OPS.map((op) => [
        op,
        (...args: unknown[]) => around(op, () => this.call('items', path, op, args), args)
      ])
    )
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: each op forwards its own arguments to the store method of that name, whose return value the worker answers unchanged.
    return remote as unknown as BotItemsRemote
  }

  /** The work store in `path`, every call answered by the worker. */
  work(path: string): BotWorkRemote {
    const remote = Object.fromEntries(
      BOT_WORK_OPS.map((op) => [op, (...args: unknown[]) => this.call('work', path, op, args)])
    )
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: each op forwards its own arguments to the store method of that name, whose return value the worker answers unchanged.
    return remote as unknown as BotWorkRemote
  }

  /** The ZTC live cards store in `path`, every call answered by the worker. */
  cards(path: string): ZtcCardsRemote {
    const remote = Object.fromEntries(
      ZTC_CARDS_OPS.map((op) => [op, (...args: unknown[]) => this.call('cards', path, op, args)])
    )
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: each op forwards its own arguments to the store method of that name, whose return value the worker answers unchanged.
    return remote as unknown as ZtcCardsRemote
  }

  /** The ZTC event engine store in `path`, every call answered by the worker. */
  events(path: string): ZtcEventsRemote {
    const remote = Object.fromEntries(
      ZTC_EVENTS_OPS.map((op) => [op, (...args: unknown[]) => this.call('events', path, op, args)])
    )
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: each op forwards its own arguments to the store method of that name, whose return value the worker answers unchanged.
    return remote as unknown as ZtcEventsRemote
  }

  /** The Pelago governance audit, proposals, and delegation store in `path`. */
  org(path: string): PelagoOrgRemote {
    const remote = Object.fromEntries(
      PELAGO_ORG_OPS.map((op) => [op, (...args: unknown[]) => this.call('org', path, op, args)])
    )
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: each op forwards its own arguments to the store method of that name.
    return remote as unknown as PelagoOrgRemote
  }

  /** The Pelago verified artifacts and shared memory provenance store in `path`. */
  artifacts(path: string): PelagoArtifactsRemote {
    const remote = Object.fromEntries(
      PELAGO_ARTIFACTS_OPS.map((op) => [
        op,
        (...args: unknown[]) => this.call('artifacts', path, op, args)
      ])
    )
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: each op forwards its own arguments to the store method of that name.
    return remote as unknown as PelagoArtifactsRemote
  }

  /** The Pelago SOP pipelines, runs, trajectory, and eval reports store in `path`. */
  pipelines(path: string): PelagoPipelinesRemote {
    const remote = Object.fromEntries(
      PELAGO_PIPELINES_OPS.map((op) => [
        op,
        (...args: unknown[]) => this.call('pipelines', path, op, args)
      ])
    )
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: each op forwards its own arguments to the store method of that name.
    return remote as unknown as PelagoPipelinesRemote
  }

  /** The Pelago IM Bridge durable pending replies, interactive prompts, approvals, and KV store in `path`. */
  imBridge(path: string): ImBridgeDbRemote {
    const remote = Object.fromEntries(
      IM_BRIDGE_DB_OPS.map((op) => [
        op,
        (...args: unknown[]) => this.call('imBridge', path, op, args)
      ])
    )
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: each op forwards its own arguments to the store method of that name.
    return remote as unknown as ImBridgeDbRemote
  }

  /** Off-main-thread SQLite storage diagnostics and safe space reclamation across Pelago databases. `checks` runs the health
   *  checks, which only read: one that takes too long ends its thread, and with it everything that waits in the same one. */
  storage(checks: BotsDbWorkerClient = this): {
    inspect: (entries: readonly PelagoDiscoveredDatabase[]) => Promise<PelagoStorageDiagnosticsSnapshot>
    reclaim: (entries: readonly PelagoDiscoveredDatabase[]) => Promise<PelagoStorageReclaimResult>
    healthCheck: (
      entry: PelagoDiscoveredDatabase,
      options?: Pick<SqliteHealthCheckOptions, 'timeBudgetMs' | 'busyTimeoutMs' | 'chunkThresholdBytes'>
    ) => Promise<SqliteDatabaseHealthOutcome>
  } {
    return {
      inspect: async (entries) =>
        (await this.call('storage', '__storage__', 'inspect', [entries])) as PelagoStorageDiagnosticsSnapshot,
      reclaim: async (entries) =>
        (await this.call(
          'storage',
          '__storage__',
          'reclaim',
          [entries],
          STORAGE_RECLAIM_TIMEOUT_MS
        )) as PelagoStorageReclaimResult,
      healthCheck: async (entry, options) => {
        const timeBudgetMs = options?.timeBudgetMs ?? healthCheckTimeMs(entry.bytes ?? 0)
        // A thread that was ended stays until SQLite has read its table, and nothing new starts before that.
        await checks.endedThreadGone(HEALTH_CHECK_MAX_MS)
        return (await checks.call(
          'storage',
          '__storage__',
          'healthCheck',
          [entry, { ...options, timeBudgetMs }],
          Math.max(1_000, timeBudgetMs + 2_500)
        )) as SqliteDatabaseHealthOutcome
      }
    }
  }

  private async endedThreadGone(waitMs: number): Promise<void> {
    let timer: NodeJS.Timeout | undefined
    const waited = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, waitMs)
    })
    await Promise.race([this.queue.retired(), waited])
    clearTimeout(timer)
  }

  dispose(): void {
    this.queue.dispose()
  }
}

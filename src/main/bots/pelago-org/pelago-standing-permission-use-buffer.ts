// Coalesced usage accounting, vault ID encoding, and host-side helpers for standing permissions.
import { createHash } from 'node:crypto'
import type { PelagoVaultStandingCall } from '../../../shared/ztc-bots/pelago-credential-vault-calls'
import type { PelagoOrgRemote } from './pelago-org-ops'
import type {
  StandingPermissionUpsertInput,
  StandingPermissionUseDelta,
  StoredStandingPermission
} from './pelago-standing-permission-queries'

const USE_FLUSH_DELAY_MS = 1_500

/** Coalesces rapid standing-permission usage bumps into periodic batched SQLite writes. */
export class StandingPermissionUseBuffer {
  private readonly pending = new Map<string, { delta: number; lastUsedAt: number }>()
  private timer: ReturnType<typeof setTimeout> | null = null
  private disposed = false

  constructor(
    private readonly persist: (updates: readonly StandingPermissionUseDelta[]) => Promise<unknown>,
    private readonly flushDelayMs = USE_FLUSH_DELAY_MS
  ) {}

  record(id: string, now = Date.now()): void {
    if (this.disposed) {
      return
    }
    const prev = this.pending.get(id)
    this.pending.set(id, {
      delta: (prev?.delta ?? 0) + 1,
      lastUsedAt: Math.max(prev?.lastUsedAt ?? 0, now)
    })
    if (!this.timer) {
      this.timer = setTimeout(() => {
        this.timer = null
        void this.flush()
      }, this.flushDelayMs)
      this.timer.unref?.()
    }
  }

  drop(ids: string | readonly string[]): void {
    const list = typeof ids === 'string' ? [ids] : ids
    for (const id of list) {
      this.pending.delete(id)
    }
  }

  overlay(row: StoredStandingPermission): StoredStandingPermission {
    const buffered = this.pending.get(row.id)
    if (!buffered) {
      return row
    }
    return {
      ...row,
      uses: row.uses + buffered.delta,
      lastUsedAt:
        row.lastUsedAt === null ? buffered.lastUsedAt : Math.max(row.lastUsedAt, buffered.lastUsedAt)
    }
  }

  async flush(): Promise<void> {
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = null
    }
    if (this.pending.size === 0) {
      return
    }
    const batch: StandingPermissionUseDelta[] = [...this.pending.entries()].map(
      ([id, { delta, lastUsedAt }]) => ({ id, delta, lastUsedAt })
    )
    this.pending.clear()
    try {
      await this.persist(batch)
    } catch {
      if (!this.disposed) {
        for (const entry of batch) {
          const prev = this.pending.get(entry.id)
          this.pending.set(entry.id, {
            delta: (prev?.delta ?? 0) + entry.delta,
            lastUsedAt: Math.max(prev?.lastUsedAt ?? 0, entry.lastUsedAt)
          })
        }
      }
    }
  }

  dispose(): void {
    this.disposed = true
    void this.flush()
  }
}

export type PelagoStandingHostOps = {
  list: () => Promise<StoredStandingPermission[]>
  upsert: (input: StandingPermissionUpsertInput) => Promise<StoredStandingPermission>
  remove: (id: string) => Promise<boolean>
  removeForBot: (botId: string) => Promise<number>
  removeForServer: (serverId: string) => Promise<number>
  recordUse: (id: string, now?: number) => void
  flushUses: () => Promise<void>
  dispose: () => void
}

export function createPelagoStandingHostOps(deps: {
  hasActiveStore: () => Promise<boolean>
  store: () => PelagoOrgRemote
  notifySaved: <T>(op: () => Promise<T>) => Promise<T>
  notifySettingsChanged: () => void
}): PelagoStandingHostOps {
  const uses = new StandingPermissionUseBuffer(async (updates) => {
    if (await deps.hasActiveStore()) {
      await deps.store().recordStandingPermissionUsesBatch(updates)
    }
  })
  return {
    list: async () =>
      (await deps.hasActiveStore())
        ? (await deps.store().listStandingPermissions()).map((row) => uses.overlay(row))
        : [],
    upsert: (input) =>
      deps.notifySaved(async () => {
        const saved = await deps.store().upsertStandingPermission(input)
        uses.drop(saved.id)
        return saved
      }),
    remove: async (id) => {
      uses.drop(id)
      return (await deps.hasActiveStore())
        ? deps.notifySaved(() => deps.store().deleteStandingPermission(id))
        : false
    },
    removeForBot: async (botId) => {
      if (!(await deps.hasActiveStore())) {
        return 0
      }
      const rows = await deps.store().listStandingPermissions()
      uses.drop(rows.filter((row) => row.botId === botId).map((row) => row.id))
      return deps.notifySaved(() => deps.store().deleteStandingPermissionsForBot(botId))
    },
    removeForServer: async (serverId) => {
      if (!(await deps.hasActiveStore())) {
        return 0
      }
      const rows = await deps.store().listStandingPermissions()
      uses.drop(rows.filter((row) => row.serverId === serverId).map((row) => row.id))
      const deleted = await deps.notifySaved(() =>
        deps.store().deleteStandingPermissionsForServer(serverId)
      )
      if (deleted > 0) {
        deps.notifySettingsChanged()
      }
      return deleted
    },
    recordUse: (id, now) => uses.record(id, now),
    flushUses: () => uses.flush(),
    dispose: () => uses.dispose()
  }
}

export function serviceCallHash(call: Pick<PelagoVaultStandingCall, 'method' | 'address'>): string {
  return createHash('sha256')
    .update(`${call.method.toUpperCase()}\0${call.address}`)
    .digest('hex')
    .slice(0, 24)
}

export const serviceStandingId = (entryId: string, call: PelagoVaultStandingCall): string =>
  `service:${entryId}:${serviceCallHash(call)}`

export const serverStandingId = (entryId: string): string => `server:${entryId}`

/** True when a host tool server has an active (non-stale) standing permission covering everyone and all tools. */
export function isToolServerAllowedWithoutAsking(
  rows: readonly StoredStandingPermission[],
  serverId: string,
  liveDigest: string | undefined
): boolean {
  if (!liveDigest) {
    return false
  }
  return rows.some(
    (row) =>
      row.kind === 'tool' &&
      row.botId === null &&
      row.toolName === null &&
      row.serverId === serverId &&
      row.serverDigest === liveDigest
  )
}

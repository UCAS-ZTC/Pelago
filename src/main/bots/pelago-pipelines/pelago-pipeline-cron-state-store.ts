// Hardened atomic JSON state store for Pelago SOP Pipeline Cron catch-up deduplication.
import { constants as fsConstants } from 'node:fs'
import { mkdir, open } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import {
  renameFileWithWindowsRetryAsync,
  unlinkFileWithWindowsRetryAsync
} from '../../../shared/file-write/windows-retry-file-operations'
import { hasForbiddenJsonKey } from '../../../shared/ztc-bots/pelago-company-snapshot-json-guard'
import { PELAGO_PIPELINE_ID_PATTERN } from '../../../shared/ztc-bots/pelago-pipeline-contract'
import {
  durableWriteTempPath,
  removeStaleDurableWriteTempFiles,
  syncDirectory
} from '../../filesystem/durable-file-write'
import { getProfileUserDataPath } from '../../orca-profiles/profile-storage-paths'
import {
  PELAGO_MAX_SCHEDULED_PIPELINES,
  type PelagoPipelineCronStateStore
} from './pelago-pipeline-scheduler'

const MAX_CRON_STATE_BYTES = 64 * 1024
const NOFOLLOW_FLAG = typeof fsConstants.O_NOFOLLOW === 'number' ? fsConstants.O_NOFOLLOW : 0
const STALE_TMP_MIN_AGE_MS = 60_000
const STALE_TMP_SWEEP_INTERVAL_MS = 5 * 60_000

function isErrnoCode(err: unknown, code: string): boolean {
  return Boolean(err && typeof err === 'object' && 'code' in err && err.code === code)
}

export type CronStateFileStoreOptions = {
  /** Override stale `.tmp` minimum age (ms) for deterministic testing. */
  staleTempMinimumAgeMs?: number
}

export function createCronStateFileStore(
  resolvePath: () => string = () =>
    join(getProfileUserDataPath(), 'pelago-pipeline-cron-state.json'),
  options: CronStateFileStoreOptions = {}
): PelagoPipelineCronStateStore {
  const staleTempMinAgeMs = options.staleTempMinimumAgeMs ?? STALE_TMP_MIN_AGE_MS
  const lastSweepByTarget = new Map<string, number>()

  const maybeSweepStaleTemps = async (target: string): Promise<void> => {
    const now = Date.now()
    const prev = lastSweepByTarget.get(target)
    if (prev !== undefined && now - prev < STALE_TMP_SWEEP_INTERVAL_MS) {
      return
    }
    lastSweepByTarget.set(target, now)
    await removeStaleDurableWriteTempFiles(target, {
      minimumAgeMs: staleTempMinAgeMs,
      cleanupOtherPids: true
    }).catch(() => undefined)
  }

  return {
    read: async () => {
      const target = resolvePath()
      await maybeSweepStaleTemps(target)
      let handle: Awaited<ReturnType<typeof open>> | null = null
      try {
        handle = await open(target, fsConstants.O_RDONLY | NOFOLLOW_FLAG)
        const info = await handle.stat()
        if (!info.isFile() || info.size > MAX_CRON_STATE_BYTES) {
          return Object.create(null) as Record<string, number>
        }
        const buf = Buffer.alloc(info.size)
        let offset = 0
        while (offset < info.size) {
          const { bytesRead } = await handle.read(buf, offset, info.size - offset, offset)
          if (bytesRead <= 0) {
            break
          }
          offset += bytesRead
        }
        const parsed: unknown = JSON.parse(buf.subarray(0, offset).toString('utf8'))
        if (
          !parsed ||
          typeof parsed !== 'object' ||
          Array.isArray(parsed) ||
          hasForbiddenJsonKey(parsed)
        ) {
          return Object.create(null) as Record<string, number>
        }
        const out = Object.create(null) as Record<string, number>
        let count = 0
        for (const [k, v] of Object.entries(parsed)) {
          if (count >= PELAGO_MAX_SCHEDULED_PIPELINES) {
            break
          }
          if (
            PELAGO_PIPELINE_ID_PATTERN.test(k) &&
            typeof v === 'number' &&
            Number.isInteger(v) &&
            v > 0
          ) {
            out[k] = v
            count += 1
          }
        }
        return out
      } catch (err) {
        if (isErrnoCode(err, 'ENOENT')) {
          return Object.create(null) as Record<string, number>
        }
        if (err instanceof SyntaxError) {
          return Object.create(null) as Record<string, number>
        }
        throw err
      } finally {
        await handle?.close().catch(() => undefined)
      }
    },

    write: async (slots) => {
      const target = resolvePath()
      const dir = dirname(target)
      await mkdir(dir, { recursive: true })
      await maybeSweepStaleTemps(target)
      const safeSlots = Object.create(null) as Record<string, number>
      let count = 0
      for (const [k, v] of Object.entries(slots)) {
        if (count >= PELAGO_MAX_SCHEDULED_PIPELINES) {
          break
        }
        if (
          PELAGO_PIPELINE_ID_PATTERN.test(k) &&
          typeof v === 'number' &&
          Number.isInteger(v) &&
          v > 0
        ) {
          safeSlots[k] = v
          count += 1
        }
      }
      const tmp = durableWriteTempPath(target)
      const flags = fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL | NOFOLLOW_FLAG
      let handle: Awaited<ReturnType<typeof open>> | null = null
      try {
        handle = await open(tmp, flags, 0o600)
        await handle.writeFile(JSON.stringify(safeSlots), 'utf8')
        await handle.sync().catch(() => undefined)
        await handle.close()
        handle = null
        await renameFileWithWindowsRetryAsync(tmp, target)
        await syncDirectory(dir)
      } catch (err) {
        await handle?.close().catch(() => undefined)
        await unlinkFileWithWindowsRetryAsync(tmp).catch(() => undefined)
        throw err
      }
    }
  }
}

// Hardened atomic JSON state store for Pelago SOP Pipeline Cron catch-up deduplication.
import { randomUUID } from 'node:crypto'
import { constants as fsConstants } from 'node:fs'
import { mkdir, open, rename, unlink } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { hasForbiddenJsonKey } from '../../../shared/ztc-bots/pelago-company-snapshot-json-guard'
import { PELAGO_PIPELINE_ID_PATTERN } from '../../../shared/ztc-bots/pelago-pipeline-contract'
import { getProfileUserDataPath } from '../../orca-profiles/profile-storage-paths'
import {
  PELAGO_MAX_SCHEDULED_PIPELINES,
  type PelagoPipelineCronStateStore
} from './pelago-pipeline-scheduler'

const MAX_CRON_STATE_BYTES = 64 * 1024
const NOFOLLOW_FLAG = typeof fsConstants.O_NOFOLLOW === 'number' ? fsConstants.O_NOFOLLOW : 0

function isErrnoCode(err: unknown, code: string): boolean {
  return Boolean(err && typeof err === 'object' && 'code' in err && err.code === code)
}

async function renameWithWindowsRetry(src: string, dst: string): Promise<void> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      await rename(src, dst)
      return
    } catch (err) {
      if (attempt < 2 && (isErrnoCode(err, 'EPERM') || isErrnoCode(err, 'EBUSY'))) {
        await new Promise((r) => setTimeout(r, 25 * (attempt + 1)))
        continue
      }
      throw err
    }
  }
}

export function createCronStateFileStore(
  resolvePath: () => string = () =>
    join(getProfileUserDataPath(), 'pelago-pipeline-cron-state.json')
): PelagoPipelineCronStateStore {
  return {
    read: async () => {
      const target = resolvePath()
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
      await mkdir(dirname(target), { recursive: true })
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
      const tmp = `${target}.${randomUUID()}.tmp`
      const flags = fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL | NOFOLLOW_FLAG
      let handle: Awaited<ReturnType<typeof open>> | null = null
      try {
        handle = await open(tmp, flags, 0o600)
        await handle.writeFile(JSON.stringify(safeSlots), 'utf8')
        await handle.sync().catch(() => undefined)
        await handle.close()
        handle = null
        await renameWithWindowsRetry(tmp, target)
      } catch (err) {
        await handle?.close().catch(() => undefined)
        await unlink(tmp).catch(() => undefined)
        throw err
      }
    }
  }
}

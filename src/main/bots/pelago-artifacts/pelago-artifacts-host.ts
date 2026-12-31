// Host wrapper for Pelago Verified Artifacts: off-main-thread DB worker access, symlink-safe freshness check & notices.
import { constants as fsConstants } from 'node:fs'
import { access, lstat, open, realpath } from 'node:fs/promises'
import { resolve } from 'node:path'
import type { BotChangeScope } from '../../../shared/bots/bot-change-scope'
import {
  PELAGO_ARTIFACT_MAX_SOURCE_BYTES,
  type PelagoMemoryProvenanceRecord,
  type PelagoVerifiedArtifact,
  type PelagoVerifiedArtifactSummary
} from '../../../shared/ztc-bots/pelago-verified-artifact-contract'
import {
  FileTooLargeError,
  readLocalFileBounded
} from '../../filesystem/local-file-io/local-regular-file-read'
import { getProfileUserDataPath } from '../../orca-profiles/profile-storage-paths'
import { decodeDirectTextBuffer } from '../../pelago-direct/pelago-direct-file-io'
import {
  PELAGO_ARTIFACT_MAX_PDF_BYTES,
  sha256Buffer
} from '../../pelago-grounding/pelago-document-source-constants'
import { sha256Text } from '../../pelago-grounding/pelago-grounded-artifact-builder'
import { windowsFsPath } from '../../wsl/filesystem/wsl-unc-drive-fs-path'
import type { BotsDbWorkerClient } from '../db-worker/bots-db-worker-client'
import { assertSafeSourceFilePath } from './pelago-artifact-source-reader'
import { pelagoArtifactsStoreFile, type PelagoArtifactsRemote } from './pelago-artifacts-ops'
import type {
  PelagoArtifactsListFilter,
  PelagoMemoryProvenanceLinkInput
} from './pelago-artifacts-store'

const MAX_FRESHNESS_SOURCES = 8

export type PelagoArtifactSourceFreshness = {
  sourceIndex: number
  status: 'fresh' | 'stale' | 'missing' | 'unchecked'
}

function buildFreshnessOpenFlags(): number {
  let flags = fsConstants.O_RDONLY
  if (typeof fsConstants.O_NONBLOCK === 'number') {
    flags |= fsConstants.O_NONBLOCK
  }
  if (typeof fsConstants.O_NOFOLLOW === 'number') {
    flags |= fsConstants.O_NOFOLLOW
  }
  return flags
}

function normalizeComparePath(p: string): string {
  const norm = resolve(p)
  return process.platform === 'win32' ? norm.toLowerCase() : norm
}

function classifyFreshnessError(err: unknown): 'stale' | 'missing' | 'unchecked' {
  if (err instanceof FileTooLargeError || err instanceof TypeError) {
    return 'stale'
  }
  const code =
    err && typeof err === 'object' && 'code' in err && typeof err.code === 'string' ? err.code : ''
  if (code === 'ENOENT' || code === 'ENOTDIR') {
    return 'missing'
  }
  return 'unchecked'
}

export class PelagoArtifactsHost {
  private readonly stores = new Map<string, PelagoArtifactsRemote>()

  constructor(
    private readonly deps: {
      db: Pick<BotsDbWorkerClient, 'artifacts'>
      notify: (scope: BotChangeScope) => void
    }
  ) {}

  store(): PelagoArtifactsRemote {
    const path = pelagoArtifactsStoreFile(getProfileUserDataPath())
    let store = this.stores.get(path)
    if (!store) {
      store = this.deps.db.artifacts(path)
      this.stores.set(path, store)
    }
    return store
  }

  private notifyChanged(botId?: string | null): void {
    this.deps.notify({
      kinds: ['artifacts'],
      ...(botId ? { botIds: [botId] } : {})
    })
  }

  async save(artifact: PelagoVerifiedArtifact): Promise<PelagoVerifiedArtifact> {
    const saved = await this.store().save(artifact)
    this.notifyChanged(saved.producerBotId)
    return saved
  }

  get(artifactId: string, includeSnapshot = true): Promise<PelagoVerifiedArtifact | null> {
    return this.store().get(artifactId, includeSnapshot)
  }

  /** Sequential, symlink-safe & BOM-consistent source SHA-256 freshness check against local disk. */
  async checkSourceFreshness(
    artifact: PelagoVerifiedArtifact
  ): Promise<PelagoArtifactSourceFreshness[]> {
    const results: PelagoArtifactSourceFreshness[] = []

    for (let sourceIndex = 0; sourceIndex < artifact.sources.length; sourceIndex += 1) {
      const source = artifact.sources[sourceIndex]!
      if (sourceIndex >= MAX_FRESHNESS_SOURCES || source.kind !== 'file' || !source.absolutePath) {
        results.push({ sourceIndex, status: 'unchecked' })
        continue
      }
      const isBinaryMedia =
        source.mediaType === 'application/pdf' ||
        source.mediaType ===
          'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
        source.mediaType === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' ||
        source.mediaType ===
          'application/vnd.openxmlformats-officedocument.presentationml.presentation'
      if (isBinaryMedia && !source.rawFileSha256) {
        results.push({ sourceIndex, status: 'unchecked' })
        continue
      }
      try {
        assertSafeSourceFilePath(source.absolutePath)
      } catch {
        results.push({ sourceIndex, status: 'unchecked' })
        continue
      }

      const fsPath = windowsFsPath(source.absolutePath)
      let handle: Awaited<ReturnType<typeof open>> | null = null
      try {
        const preStat = await lstat(fsPath, { bigint: true })
        if (preStat.isSymbolicLink() || !preStat.isFile()) {
          results.push({ sourceIndex, status: 'unchecked' })
          continue
        }
        // Reject swapped intermediate directory symlinks/junctions (canonical path must match stored realpath).
        const currentReal = await realpath(fsPath)
        if (normalizeComparePath(currentReal) !== normalizeComparePath(fsPath)) {
          results.push({ sourceIndex, status: 'unchecked' })
          continue
        }

        handle = await open(fsPath, buildFreshnessOpenFlags())
        const stats = await handle.stat({ bigint: true })
        if (!stats.isFile() || stats.dev !== preStat.dev || stats.ino !== preStat.ino) {
          results.push({ sourceIndex, status: 'unchecked' })
          continue
        }

        const maxBytes = isBinaryMedia
          ? PELAGO_ARTIFACT_MAX_PDF_BYTES
          : PELAGO_ARTIFACT_MAX_SOURCE_BYTES
        const sizeNum = Number(stats.size)
        if (sizeNum > maxBytes) {
          results.push({ sourceIndex, status: 'stale' })
          continue
        }

        const buf = await readLocalFileBounded(handle, maxBytes, sizeNum)
        let currentHash: string
        if (source.rawFileSha256) {
          currentHash = sha256Buffer(buf)
        } else {
          try {
            currentHash = sha256Text(
              decodeDirectTextBuffer(buf, source.absolutePath, source.label)
            )
          } catch {
            results.push({ sourceIndex, status: 'stale' })
            continue
          }
        }
        const expectedHash = source.rawFileSha256 ?? source.contentSha256
        results.push({ sourceIndex, status: currentHash === expectedHash ? 'fresh' : 'stale' })
      } catch (err) {
        results.push({ sourceIndex, status: classifyFreshnessError(err) })
      } finally {
        await handle?.close().catch(() => undefined)
      }
    }
    return results
  }

  getManySummaries(artifactIds: readonly string[]): Promise<PelagoVerifiedArtifactSummary[]> {
    return this.store().getManySummaries(artifactIds)
  }

  list(filter?: PelagoArtifactsListFilter): Promise<PelagoVerifiedArtifactSummary[]> {
    return this.store().list(filter)
  }

  async listInWindow(filter: {
    sinceMs: number
    untilMs: number
    limit?: number
  }): Promise<PelagoVerifiedArtifactSummary[]> {
    const storePath = pelagoArtifactsStoreFile(getProfileUserDataPath())
    if (!this.stores.has(storePath)) {
      const exists = await access(storePath).then(
        () => true,
        () => false
      )
      if (!exists) {
        return []
      }
    }
    return this.store().listInWindow(filter)
  }

  async remove(artifactId: string): Promise<boolean> {
    const removed = await this.store().remove(artifactId)
    if (removed) {
      this.notifyChanged(null)
    }
    return removed
  }

  async removeByBot(botId: string): Promise<number> {
    const storePath = pelagoArtifactsStoreFile(getProfileUserDataPath())
    if (!this.stores.has(storePath)) {
      const exists = await access(storePath).then(
        () => true,
        () => false
      )
      if (!exists) {
        return 0
      }
    }
    const count = await this.store().removeByBot(botId)
    if (count > 0) {
      this.notifyChanged(botId)
    }
    return count
  }

  async linkMemoryProvenance(
    input: PelagoMemoryProvenanceLinkInput
  ): Promise<PelagoMemoryProvenanceRecord | null> {
    const linked = await this.store().linkMemoryProvenance(input)
    if (linked) {
      this.notifyChanged(null)
    }
    return linked
  }

  listMemoryProvenance(scopeKey: string): Promise<PelagoMemoryProvenanceRecord[]> {
    return this.store().listMemoryProvenance(scopeKey)
  }

  async unlinkMemoryProvenance(scopeKey: string, factText: string): Promise<boolean> {
    const unlinked = await this.store().unlinkMemoryProvenance(scopeKey, factText)
    if (unlinked) {
      this.notifyChanged(null)
    }
    return unlinked
  }

  dispose(): void {
    this.stores.clear()
  }
}

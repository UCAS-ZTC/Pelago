// Host wrapper for Pelago Verified Artifacts: off-main-thread DB worker access, async freshness check & change notices.
import { constants as fsConstants } from 'node:fs'
import { access, open } from 'node:fs/promises'
import type { BotChangeScope } from '../../../shared/bots/bot-change-scope'
import {
  PELAGO_ARTIFACT_MAX_SOURCE_BYTES,
  type PelagoMemoryProvenanceRecord,
  type PelagoVerifiedArtifact,
  type PelagoVerifiedArtifactSummary
} from '../../../shared/ztc-bots/pelago-verified-artifact-contract'
import { readLocalFileBounded } from '../../filesystem/local-file-io/local-regular-file-read'
import { getProfileUserDataPath } from '../../orca-profiles/profile-storage-paths'
import { sha256Text } from '../../pelago-grounding/pelago-grounded-artifact-builder'
import { windowsFsPath } from '../../wsl/filesystem/wsl-unc-drive-fs-path'
import type { BotsDbWorkerClient } from '../db-worker/bots-db-worker-client'
import { pelagoArtifactsStoreFile, type PelagoArtifactsRemote } from './pelago-artifacts-ops'
import type {
  PelagoArtifactsListFilter,
  PelagoMemoryProvenanceLinkInput
} from './pelago-artifacts-store'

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

  /** Async fd-safe (`O_NOFOLLOW | O_NONBLOCK`) source SHA-256 freshness check against local disk. */
  async checkSourceFreshness(
    artifact: PelagoVerifiedArtifact
  ): Promise<PelagoArtifactSourceFreshness[]> {
    return Promise.all(
      artifact.sources.map(async (source, sourceIndex): Promise<PelagoArtifactSourceFreshness> => {
        if (source.kind !== 'file' || !source.absolutePath) {
          return { sourceIndex, status: 'unchecked' }
        }
        let handle: Awaited<ReturnType<typeof open>> | null = null
        try {
          handle = await open(windowsFsPath(source.absolutePath), buildFreshnessOpenFlags())
          const stats = await handle.stat()
          if (!stats.isFile()) {
            return { sourceIndex, status: 'missing' }
          }
          if (stats.size > PELAGO_ARTIFACT_MAX_SOURCE_BYTES) {
            return { sourceIndex, status: 'stale' }
          }
          const buf = await readLocalFileBounded(
            handle,
            PELAGO_ARTIFACT_MAX_SOURCE_BYTES,
            stats.size
          )
          const currentHash = sha256Text(buf.toString('utf8'))
          return { sourceIndex, status: currentHash === source.contentSha256 ? 'fresh' : 'stale' }
        } catch {
          return { sourceIndex, status: 'missing' }
        } finally {
          await handle?.close().catch(() => undefined)
        }
      })
    )
  }

  getManySummaries(artifactIds: readonly string[]): Promise<PelagoVerifiedArtifactSummary[]> {
    return this.store().getManySummaries(artifactIds)
  }

  list(filter?: PelagoArtifactsListFilter): Promise<PelagoVerifiedArtifactSummary[]> {
    return this.store().list(filter)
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

// High-level PelagoReferencesHost owning the SQLite reference store, scratch pool, temporalIndex, and 12-kind registry.
import { join } from 'node:path'
import type {
  PelagoReferenceCandidate,
  PelagoResolvedReference,
  PelagoScratchReference,
  PelagoTemporalIndexEntry
} from '../../shared/references/pelago-reference-contracts'
import { buildPelagoReferencedObjectsContext, type PelagoTurnReferenceMessage } from './pelago-reference-context'
import { evaluateDefaultReferenceAccess } from './pelago-reference-access'
import { registerAllPelagoReferenceProviders } from './pelago-reference-providers-org'
import type { PelagoReferenceDataSources } from './pelago-reference-providers-types'
import {
  PelagoReferenceRegistry,
  type PelagoReferenceAccessContext,
  type PelagoReferenceResolveOptions,
  type PelagoReferenceSearchOptions
} from './pelago-reference-registry'
import { PelagoReferenceStore, type PelagoReferenceBacklink } from './pelago-reference-store'
import { PelagoScratchPool, type CreatePelagoScratchInput } from './pelago-scratch-pool'
import { PelagoTemporalIndex, type TemporalClaimInput } from './pelago-temporal-index'

export const PELAGO_REFERENCES_DB_FILENAME = 'pelago-references.db'

export class PelagoReferencesHost {
  readonly store: PelagoReferenceStore
  readonly scratchPool: PelagoScratchPool
  readonly temporalIndex: PelagoTemporalIndex
  readonly registry: PelagoReferenceRegistry

  constructor(options: {
    dbPath: string
    sources?: Omit<PelagoReferenceDataSources, 'scratchPool'>
    defaultCheckAccess?: Parameters<PelagoReferenceRegistry['setDefaultCheckAccess']>[0]
  }) {
    this.store = PelagoReferenceStore.open(options.dbPath)
    this.registry = new PelagoReferenceRegistry()
    this.registry.setDefaultCheckAccess(
      options.defaultCheckAccess ?? ((ref, _opts, ctx) => evaluateDefaultReferenceAccess(ref, ctx))
    )
    this.scratchPool = new PelagoScratchPool(this.store, (uri) => {
      this.registry.invalidateCache(uri)
    })
    this.temporalIndex = new PelagoTemporalIndex(this.store)
    registerAllPelagoReferenceProviders(this.registry, {
      ...options.sources,
      scratchPool: this.scratchPool
    })
  }

  static openInDir(
    dirPath: string,
    sources?: Omit<PelagoReferenceDataSources, 'scratchPool'>,
    options?: {
      defaultCheckAccess?: Parameters<PelagoReferenceRegistry['setDefaultCheckAccess']>[0]
    }
  ): PelagoReferencesHost {
    return new PelagoReferencesHost({
      dbPath: join(dirPath, PELAGO_REFERENCES_DB_FILENAME),
      sources,
      defaultCheckAccess: options?.defaultCheckAccess
    })
  }

  dispose(): void {
    this.store.dispose()
  }

  shrinkMemory(): void {
    this.store.shrinkMemory()
  }

  search(
    options: PelagoReferenceSearchOptions,
    ctx: PelagoReferenceAccessContext = {}
  ): Promise<PelagoReferenceCandidate[]> {
    return this.registry.search(options, ctx)
  }

  resolve(
    uri: string,
    options: PelagoReferenceResolveOptions = {},
    ctx: PelagoReferenceAccessContext = {}
  ): Promise<PelagoResolvedReference | null> {
    return this.registry.resolve(uri, options, ctx)
  }

  createScratch(input: CreatePelagoScratchInput, now = Date.now()): PelagoScratchReference {
    return this.scratchPool.create(input, now)
  }

  listScratch(options?: { includeExpired?: boolean; limit?: number; now?: number }): PelagoScratchReference[] {
    return this.scratchPool.list(options)
  }

  deleteScratch(idOrUri: string, now = Date.now()): { deleted: boolean; preservedBecauseCited: boolean } {
    return this.scratchPool.delete(idOrUri, now)
  }

  markScratchCited(
    idOrUri: string,
    sessionId: string,
    now = Date.now(),
    messageId?: string
  ): PelagoScratchReference | null {
    return this.scratchPool.markCited(idOrUri, sessionId, now, messageId)
  }

  /**
   * Called when a message is submitted: pins any cited `pelago://scratch/<id>` items permanently,
   * records backlinks, and indexes verbatim temporal excerpts for all `pelago://` references.
   */
  recordMessageCitations(input: {
    sessionId: string
    messageId: string
    text: string
    sentAt?: number
  }): {
    citedScratchIds: string[]
    referencedUris: string[]
    temporalEntries: PelagoTemporalIndexEntry[]
  } {
    const sentAt = input.sentAt ?? Date.now()
    const { citedScratchIds, referencedUris } = this.scratchPool.citeReferencesInMessage({
      text: input.text,
      sessionId: input.sessionId,
      messageId: input.messageId,
      now: sentAt
    })
    const temporalEntries = this.temporalIndex.indexMessageReferences({
      sessionId: input.sessionId,
      messageId: input.messageId,
      sourceText: input.text,
      sourceSentAt: sentAt,
      now: sentAt
    })
    return { citedScratchIds, referencedUris, temporalEntries }
  }

  indexTemporalClaims(input: {
    sessionId: string
    messageId: string
    sourceText: string
    sourceSentAt: number
    claims: readonly TemporalClaimInput[]
    now?: number
  }) {
    return this.temporalIndex.indexMessageClaims(input)
  }

  queryTemporal(filter: {
    referenceUri?: string
    sessionId?: string
    startDate?: string
    endDate?: string
    limit?: number
  }): PelagoTemporalIndexEntry[] {
    return this.temporalIndex.query(filter)
  }

  listBacklinks(referenceUri: string, limit = 50): PelagoReferenceBacklink[] {
    return this.store.listBacklinks(referenceUri, limit)
  }

  buildTurnContext(
    messages: readonly PelagoTurnReferenceMessage[],
    ctx: PelagoReferenceAccessContext
  ): Promise<{ block: string; resolved: PelagoResolvedReference[] }> {
    return buildPelagoReferencedObjectsContext({
      registry: this.registry,
      messages,
      ctx
    })
  }
}

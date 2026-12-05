// Host wrapper for Hark-style live cards: profile-scoped DB worker access + real-time change notices.
import type { BotChangeScope } from '../../../shared/bots/bot-change-scope'
import {
  ZTC_CARD_SHARED_OWNER_ID,
  type ZtcCardAction,
  type ZtcCardRecord
} from '../../../shared/ztc-cards/ztc-card-schema'
import { getProfileUserDataPath } from '../../orca-profiles/profile-storage-paths'
import type { BotsDbWorkerClient } from '../db-worker/bots-db-worker-client'
import { ztcCardsStoreFile, type ZtcCardsRemote } from './ztc-cards-ops'
import type {
  ZtcCardMetaUpdates,
  ZtcCardPatchPointInput,
  ZtcCardUpsertInput,
  ZtcCardsListFilter
} from './ztc-cards-store'

export type ZtcCardActionEventListener = (input: {
  card: ZtcCardRecord
  action: ZtcCardAction
  context?: Record<string, unknown>
}) => Promise<unknown> | unknown

export class ZtcCardsHost {
  private readonly stores = new Map<string, ZtcCardsRemote>()
  private actionEventListener: ZtcCardActionEventListener | null = null

  constructor(
    private readonly deps: {
      db: Pick<BotsDbWorkerClient, 'cards'>
      notify: (scope: BotChangeScope) => void
    }
  ) {}

  store(): ZtcCardsRemote {
    const path = ztcCardsStoreFile(getProfileUserDataPath())
    let store = this.stores.get(path)
    if (!store) {
      store = this.deps.db.cards(path)
      this.stores.set(path, store)
    }
    return store
  }

  /** Connects card `emit_event` actions to the ZTC Event Engine once installed. */
  setActionEventListener(listener: ZtcCardActionEventListener | null): void {
    this.actionEventListener = listener
  }

  async emitActionEvent(input: {
    card: ZtcCardRecord
    action: ZtcCardAction
    context?: Record<string, unknown>
  }): Promise<{ handled: boolean; result?: unknown }> {
    if (!this.actionEventListener) {
      return { handled: false }
    }
    return { handled: true, result: await this.actionEventListener(input) }
  }

  private notifyOwner(ownerBotId: string): void {
    this.deps.notify({
      kinds: ['cards'],
      ...(ownerBotId !== ZTC_CARD_SHARED_OWNER_ID ? { botIds: [ownerBotId] } : {})
    })
  }

  list(filter?: ZtcCardsListFilter): Promise<ZtcCardRecord[]> {
    return this.store().list(filter)
  }

  get(ownerBotId: string, cardId: string): Promise<ZtcCardRecord | null> {
    return this.store().get(ownerBotId, cardId)
  }

  async upsert(input: ZtcCardUpsertInput): Promise<ZtcCardRecord> {
    const saved = await this.store().upsert(input)
    this.notifyOwner(saved.ownerBotId)
    return saved
  }

  async patchPoint(input: ZtcCardPatchPointInput): Promise<ZtcCardRecord> {
    const saved = await this.store().patchPoint(input)
    this.notifyOwner(saved.ownerBotId)
    return saved
  }

  async updateMeta(
    ownerBotId: string,
    cardId: string,
    updates: ZtcCardMetaUpdates
  ): Promise<ZtcCardRecord | null> {
    const saved = await this.store().updateMeta(ownerBotId, cardId, updates)
    if (saved) {
      this.notifyOwner(saved.ownerBotId)
    }
    return saved
  }

  async remove(ownerBotId: string, cardId: string): Promise<boolean> {
    const removed = await this.store().remove(ownerBotId, cardId)
    if (removed) {
      this.notifyOwner(ownerBotId)
    }
    return removed
  }

  async removeByBot(ownerBotId: string): Promise<number> {
    const count = await this.store().removeByBot(ownerBotId)
    if (count > 0) {
      this.notifyOwner(ownerBotId)
    }
    return count
  }

  dispose(): void {
    this.stores.clear()
    this.actionEventListener = null
  }
}

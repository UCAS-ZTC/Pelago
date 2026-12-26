// SQLite-backed store for active IM interactive question wizards & pipeline gate retry-note prompts.
import type { ImBridgeChannelId } from '../../shared/im-bridge/im-bridge-schemas'
import { INLINE_PROMPT_CALLBACK_TTL_MS } from './im-bridge-callback-registry'
import type { ImBridgeDbRemote } from './im-bridge-sqlite-ops'
import type { DurableImPendingPrompt } from './im-bridge-sqlite-schema'

/** Short explicit arming window (10m) so a forgotten gate note never hijacks unrelated DMs hours later. */
export const GATE_NOTE_ARM_TTL_MS = 10 * 60_000

export type ImSerializedPromptQuestion = {
  id: string
  header?: string
  question: string
  multiSelect: boolean
  freeTextQuestionId?: string
  options: { id: string; label: string; description?: string }[]
}

export type ImQuestionWizardState = {
  kind: 'question_wizard'
  sessionId: string
  itemId: string
  screenAskId?: string
  botName?: string
  questions: ImSerializedPromptQuestion[]
  stepIndex: number
  answers: Record<string, { optionIds: string[]; other?: string }>
  awaitingTextInput: boolean
}

export type ImGateNoteState = {
  kind: 'gate_note'
  proposalId: string
  runId: string
  screenAskId?: string
  expectedStepExecId?: string
  isHumanApproval?: boolean
  summary: string
}

export type ImInteractivePromptState = ImQuestionWizardState | ImGateNoteState

export type LiveImInteractivePrompt = {
  targetKey: string
  channel: ImBridgeChannelId
  dmChatId: string
  ownerUserId: string
  state: ImInteractivePromptState
  cardMessageIds: string[]
  createdAt: number
  expiresAt: number
}

export class ImInteractivePromptStore {
  private readonly prompts = new Map<string, LiveImInteractivePrompt>()
  private hydrated: Promise<void> | null = null

  constructor(private readonly db?: ImBridgeDbRemote) {}

  private keyOf = (targetKey: string, channel: ImBridgeChannelId): string => `${channel}\0${targetKey}`

  ensureHydrated(): Promise<void> {
    if (!this.hydrated) {
      const p = (async () => {
        if (!this.db) {
          return
        }
        const rows = await this.db.listPendingPrompts(Date.now())
        for (const row of rows) {
          try {
            const state = JSON.parse(row.stateJson) as ImInteractivePromptState
            if (!state || (state.kind !== 'question_wizard' && state.kind !== 'gate_note')) {
              continue
            }
            const k = this.keyOf(row.targetKey, row.channel)
            if (!this.prompts.has(k)) {
              this.prompts.set(k, {
                targetKey: row.targetKey,
                channel: row.channel,
                dmChatId: row.dmChatId,
                ownerUserId: row.ownerUserId,
                state,
                cardMessageIds: [...row.cardMessageIds],
                createdAt: row.createdAt,
                expiresAt: row.expiresAt
              })
            }
          } catch {
            // Skip corrupt JSON rows safely.
          }
        }
      })().catch(() => {
        if (this.hydrated === p) {
          this.hydrated = null
        }
      })
      this.hydrated = p
    }
    return this.hydrated
  }

  get(targetKey: string, channel: ImBridgeChannelId): LiveImInteractivePrompt | undefined {
    const rec = this.prompts.get(this.keyOf(targetKey, channel))
    if (!rec || rec.expiresAt <= Date.now()) {
      if (rec) {
        this.prompts.delete(this.keyOf(targetKey, channel))
      }
      return undefined
    }
    return rec
  }

  async save(input: {
    targetKey: string
    channel: ImBridgeChannelId
    dmChatId: string
    ownerUserId: string
    state: ImInteractivePromptState
    cardMessageId?: string
  }): Promise<LiveImInteractivePrompt> {
    const k = this.keyOf(input.targetKey, input.channel)
    const prev = this.prompts.get(k)
    const now = Date.now()
    const ids = new Set(prev?.cardMessageIds ?? [])
    if (input.cardMessageId) {
      ids.add(input.cardMessageId)
    }
    const ttl =
      input.state.kind === 'gate_note' ? GATE_NOTE_ARM_TTL_MS : INLINE_PROMPT_CALLBACK_TTL_MS
    const rec: LiveImInteractivePrompt = {
      targetKey: input.targetKey,
      channel: input.channel,
      dmChatId: input.dmChatId,
      ownerUserId: input.ownerUserId,
      state: input.state,
      cardMessageIds: [...ids],
      createdAt: prev?.createdAt ?? now,
      expiresAt: now + ttl
    }
    this.prompts.set(k, rec)
    const kind: DurableImPendingPrompt['kind'] =
      input.state.kind === 'gate_note'
        ? 'gate_note'
        : input.state.questions.length > 1
          ? 'multi_question'
          : input.state.questions[0]?.multiSelect
            ? 'multi_select'
            : 'free_text'
    await this.db
      ?.upsertPendingPrompt({
        targetKey: rec.targetKey,
        kind,
        channel: rec.channel,
        dmChatId: rec.dmChatId,
        ownerUserId: rec.ownerUserId,
        ...(input.state.kind === 'question_wizard'
          ? { sessionId: input.state.sessionId, itemId: input.state.itemId }
          : { proposalId: input.state.proposalId }),
        stateJson: JSON.stringify(rec.state),
        cardMessageIds: rec.cardMessageIds,
        createdAt: rec.createdAt,
        expiresAt: rec.expiresAt
      })
      .catch(() => undefined)
    return rec
  }

  async deleteTarget(targetKey: string): Promise<void> {
    for (const [k, rec] of this.prompts.entries()) {
      if (rec.targetKey === targetKey) {
        this.prompts.delete(k)
      }
    }
    await this.db?.deletePendingPromptByTarget(targetKey).catch(() => undefined)
  }

  invalidateChannel(channel: ImBridgeChannelId): void {
    for (const [k, rec] of this.prompts.entries()) {
      if (rec.channel === channel) {
        this.prompts.delete(k)
      }
    }
    void this.db?.deletePendingPromptsForChannel(channel).catch(() => undefined)
  }

  findTextPromptForOwner(
    channel: ImBridgeChannelId,
    dmChatId: string,
    ownerUserId: string,
    replyToMessageId?: string
  ): LiveImInteractivePrompt | null {
    const now = Date.now()
    const live: LiveImInteractivePrompt[] = []
    for (const [k, rec] of this.prompts.entries()) {
      if (rec.expiresAt <= now) {
        this.prompts.delete(k)
        continue
      }
      if (rec.channel === channel && rec.dmChatId === dmChatId && rec.ownerUserId === ownerUserId) {
        live.push(rec)
      }
    }
    if (replyToMessageId) {
      // Explicit reply to a specific message: match ONLY if it targets an interactive prompt card; NEVER fall through to armed[0].
      const byReply = live.find((r) => r.cardMessageIds.includes(replyToMessageId))
      return byReply ?? null
    }
    const armed = live
      .filter((r) => r.state.kind === 'gate_note' || r.state.awaitingTextInput)
      .sort((a, b) => b.createdAt - a.createdAt)
    return armed[0] ?? null
  }

  getPendingCounts(): Record<ImBridgeChannelId, number> {
    const now = Date.now()
    const counts: Record<ImBridgeChannelId, number> = { feishu: 0, telegram: 0 }
    for (const rec of this.prompts.values()) {
      if (rec.expiresAt > now) {
        counts[rec.channel] += 1
      }
    }
    return counts
  }

  clear(): void {
    this.prompts.clear()
  }
}

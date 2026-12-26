// Non-intrusive background Thread Brief clerk: Model Routing Center economy tier + 0-token fallback, anti-spam evidence signatures & inline revise.
import { join } from 'node:path'
import type {
  PelagoThreadBrief,
  PelagoThreadBriefConfig,
  PelagoTopicProposal,
  PelagoTopicProposalStatus
} from '../../../shared/references/pelago-reference-contracts'
import type { ModelFabricRuntimeService } from '../../model-fabric/model-fabric-runtime-service'
import { scrubDirectToolText } from '../../pelago-direct/pelago-direct-output-sanitizer'
import { resolveExtractionModelSelection } from '../../pelago-grounding/pelago-grounded-model-selection'
import {
  dismissTopicProposal,
  evaluateCrossThreadTopicCluster,
  reviseTopicProposalInline
} from './pelago-thread-brief-proposals'
import { PelagoThreadBriefStore } from './pelago-thread-brief-store'
import {
  buildDeterministicThreadBrief,
  buildThreadBriefLlmPrompt,
  buildThreadBriefMaterial,
  isDismissFeedback,
  parseThreadBriefJson,
  type ThreadBriefMessageInput
} from './pelago-thread-brief-summarizer'

export const PELAGO_THREAD_BRIEF_DB_FILENAME = 'pelago-thread-briefs.db'

export const DEFAULT_THREAD_BRIEF_CONFIG: PelagoThreadBriefConfig = {
  enabled: true,
  minUserTurns: 2,
  minNewChars: 240,
  clusterThreads: 3,
  clusterSpreadDays: 2
}

export type ThreadBriefEconomyRunner = (input: {
  system: string
  prompt: string
  signal?: AbortSignal
}) => Promise<{ text: string; modelUsed: string } | null>

export type ThreadBriefClerkOptions = {
  dbPath: string
  config?: Partial<PelagoThreadBriefConfig>
  economyRunner?: ThreadBriefEconomyRunner | null
  modelFabricService?: Pick<ModelFabricRuntimeService, 'completeIrText' | 'store'> | null
  checkBudgetHardLocked?: () => Promise<string | null> | string | null
  readVaultSecrets?: () => Promise<readonly string[]> | readonly string[]
}

const MAX_REVISION_TRAIL = 10

function normalizeConfig(partial?: Partial<PelagoThreadBriefConfig>): PelagoThreadBriefConfig {
  const clamp = (v: number | undefined, lo: number, hi: number, fb: number) =>
    typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.floor(v))) : fb
  return {
    enabled: partial?.enabled ?? DEFAULT_THREAD_BRIEF_CONFIG.enabled,
    minUserTurns: clamp(partial?.minUserTurns, 1, 50, DEFAULT_THREAD_BRIEF_CONFIG.minUserTurns),
    minNewChars: clamp(partial?.minNewChars, 0, 50_000, DEFAULT_THREAD_BRIEF_CONFIG.minNewChars),
    clusterThreads: clamp(partial?.clusterThreads, 2, 25, DEFAULT_THREAD_BRIEF_CONFIG.clusterThreads),
    clusterSpreadDays: clamp(partial?.clusterSpreadDays, 1, 30, DEFAULT_THREAD_BRIEF_CONFIG.clusterSpreadDays)
  }
}

export class PelagoThreadBriefClerk {
  readonly store: PelagoThreadBriefStore
  private readonly config: PelagoThreadBriefConfig
  private readonly economyRunner: ThreadBriefEconomyRunner | null | undefined
  private readonly modelFabricService: Pick<ModelFabricRuntimeService, 'completeIrText' | 'store'> | null
  private readonly checkBudgetHardLocked?: () => Promise<string | null> | string | null
  private readonly readVaultSecrets?: () => Promise<readonly string[]> | readonly string[]

  constructor(options: ThreadBriefClerkOptions) {
    this.store = PelagoThreadBriefStore.open(options.dbPath)
    this.config = normalizeConfig(options.config)
    this.economyRunner = options.economyRunner
    this.modelFabricService = options.modelFabricService ?? null
    this.checkBudgetHardLocked = options.checkBudgetHardLocked
    this.readVaultSecrets = options.readVaultSecrets
  }

  static openInDir(
    dirPath: string,
    options: Omit<ThreadBriefClerkOptions, 'dbPath'> = {}
  ): PelagoThreadBriefClerk {
    return new PelagoThreadBriefClerk({ ...options, dbPath: join(dirPath, PELAGO_THREAD_BRIEF_DB_FILENAME) })
  }

  dispose(): void { this.store.dispose() }
  shrinkMemory(): void { this.store.shrinkMemory() }
  getBrief(threadId: string): PelagoThreadBrief | null { return this.store.getBrief(threadId) }
  listBriefs(limit = 100): PelagoThreadBrief[] { return this.store.listBriefs(limit) }
  listProposals(options?: { status?: PelagoTopicProposalStatus; limit?: number }): PelagoTopicProposal[] {
    return this.store.listProposals(options)
  }

  private async readSecrets(): Promise<readonly string[]> {
    return this.readVaultSecrets ? await Promise.resolve(this.readVaultSecrets()) : []
  }

  private async runEconomyModel(system: string, prompt: string): Promise<{ text: string; modelUsed: string } | null> {
    if (this.checkBudgetHardLocked) {
      const lockReason = await Promise.resolve(this.checkBudgetHardLocked()).catch(() => 'locked')
      if (lockReason) { return null }
    }
    if (this.economyRunner !== undefined) {
      return this.economyRunner ? this.economyRunner({ system, prompt }).catch(() => null) : null
    }
    if (!this.modelFabricService) { return null }
    try {
      const picked = await resolveExtractionModelSelection(
        this.modelFabricService as ModelFabricRuntimeService,
        'tier:economy',
        ['economy'],
        'economy'
      )
      const res = await this.modelFabricService.completeIrText(
        { sessionId: 'pelago-thread-brief-clerk', agent: 'pelago-direct', selection: picked.selection },
        {
          model: picked.selection.modelId,
          system: [system],
          messages: [{ role: 'user', parts: [{ kind: 'text', text: prompt }] }],
          tools: [],
          stream: false,
          maxTokens: 700,
          temperature: 0.1
        }
      )
      return { text: res.text, modelUsed: `${picked.selection.providerId}/${picked.selection.modelId}` }
    } catch {
      return null
    }
  }

  /** Incrementally updates a brief; skips when `evidenceSignature` matches or growth < `minNewChars`. */
  async updateBrief(input: {
    threadId: string
    messages: readonly ThreadBriefMessageInput[]
    manual?: boolean
    now?: number
  }): Promise<{ brief: PelagoThreadBrief | null; reused: boolean; proposal: PelagoTopicProposal | null }> {
    const manual = input.manual === true
    if (!this.config.enabled && !manual) { return { brief: null, reused: true, proposal: null } }
    const secrets = await this.readSecrets()
    const material = buildThreadBriefMaterial(input.messages, secrets)
    if (!material || (material.userTurns < this.config.minUserTurns && !manual)) {
      return { brief: null, reused: true, proposal: null }
    }

    const existing = this.store.getBrief(input.threadId)
    if (existing) {
      if (existing.evidenceSignature === material.evidenceSignature) {
        return { brief: existing, reused: true, proposal: null }
      }
      if (!manual && material.text.length - existing.materialLen < this.config.minNewChars) {
        return { brief: existing, reused: true, proposal: null }
      }
    }

    const now = input.now ?? Date.now()
    const { system, prompt } = buildThreadBriefLlmPrompt(material.text, existing)
    const llmOut = await this.runEconomyModel(system, prompt)
    const parsedLlm = llmOut ? parseThreadBriefJson(llmOut.text, material.text) : null
    const draft = parsedLlm ?? buildDeterministicThreadBrief(material, existing)

    const saved = this.store.upsertBrief({
      threadId: input.threadId,
      topic: scrubDirectToolText(draft.topic, secrets),
      goal: scrubDirectToolText(draft.goal, secrets),
      objects: draft.objects.map((o) => scrubDirectToolText(o, secrets)),
      decisions: draft.decisions.map((d) => ({
        text: scrubDirectToolText(d.text, secrets),
        quote: scrubDirectToolText(d.quote, secrets)
      })),
      openItems: draft.openItems.map((o) => ({
        text: scrubDirectToolText(o.text, secrets),
        quote: scrubDirectToolText(o.quote, secrets)
      })),
      evidenceSignature: material.evidenceSignature,
      materialLen: material.text.length,
      userTurns: material.userTurns,
      modelUsed: parsedLlm ? (llmOut?.modelUsed ?? 'economy') : null,
      mode: parsedLlm ? 'llm' : 'deterministic',
      revisions: existing?.revisions ?? [],
      dismissedAt: existing?.dismissedAt ?? null,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now
    })
    const proposal = evaluateCrossThreadTopicCluster({ store: this.store, seed: saved, config: this.config, now })
    return { brief: saved, reused: false, proposal }
  }

  /** One-sentence founder inline `revise` on a brief (preserves `evidenceSignature`). */
  async reviseBrief(threadId: string, rawFeedback: string, now = Date.now()): Promise<PelagoThreadBrief | null> {
    const existing = this.store.getBrief(threadId)
    if (!existing) { return null }
    const secrets = await this.readSecrets()
    const feedback = scrubDirectToolText(rawFeedback.trim(), secrets).slice(0, 1000)
    if (!feedback) { return null }
    const revisions = [...existing.revisions, { at: now, feedback }].slice(-MAX_REVISION_TRAIL)
    if (isDismissFeedback(feedback)) {
      return this.store.upsertBrief({ ...existing, dismissedAt: now, revisions, updatedAt: now })
    }
    const llmOut = await this.runEconomyModel(
      'Apply the founder correction to this thread brief. Return ONLY JSON: {"topic":"...","goal":"..."}.',
      `Current topic: ${existing.topic}\nCurrent goal: ${existing.goal}\nFounder feedback: ${feedback}`
    )
    let nextTopic = existing.topic
    let nextGoal = feedback
    if (llmOut?.text) {
      const match = /\{[\s\S]*\}/.exec(llmOut.text)
      if (match) {
        try {
          const parsed = JSON.parse(match[0]) as Record<string, unknown>
          if (typeof parsed.topic === 'string' && parsed.topic.trim()) {
            nextTopic = scrubDirectToolText(parsed.topic.trim().slice(0, 200), secrets)
          }
          if (typeof parsed.goal === 'string' && parsed.goal.trim()) {
            nextGoal = scrubDirectToolText(parsed.goal.trim().slice(0, 260), secrets)
          }
        } catch {
          // Deterministic inline goal update stays active.
        }
      }
    }
    return this.store.upsertBrief({
      ...existing,
      topic: nextTopic,
      goal: nextGoal,
      revisions,
      dismissedAt: null,
      updatedAt: now
    })
  }

  async reviseProposal(proposalId: string, rawFeedback: string, now = Date.now()): Promise<PelagoTopicProposal | null> {
    const secrets = await this.readSecrets()
    return reviseTopicProposalInline({
      store: this.store,
      proposalId,
      rawFeedback,
      secrets,
      runEconomy: (system, prompt) => this.runEconomyModel(system, prompt),
      now
    })
  }

  dismissProposal(proposalId: string, now = Date.now()): PelagoTopicProposal | null {
    return dismissTopicProposal(this.store, proposalId, now)
  }
}

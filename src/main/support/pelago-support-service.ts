// Structurally Zero-Privilege 30-Minute Pure In-Memory Ephemeral Support Session Service (100% Electron-free).
import { randomUUID } from 'node:crypto'
import {
  SUPPORT_SESSION_MAX_TURNS,
  SUPPORT_SESSION_TTL_MS,
  type SupportDiagnosticBundle,
  type SupportFallbackReason,
  type SupportHealthSnapshot,
  type SupportLocale,
  type SupportSendMessageResult,
  type SupportSessionInfo,
  type SupportSessionMessage
} from '../../shared/support/pelago-support-contract'
import type { ModelFabricIrRequest } from '../model-fabric/model-fabric-ir-types'
import { buildSanitizedSupportBundle } from './pelago-support-bundle'
import {
  screenSupportModelInbound,
  screenUserSupportInput,
  scrubOutboundWithVaultSecrets
} from './pelago-support-dlp'
import {
  collectSupportHealthSnapshot,
  runOfflineDeterministicTriage,
  type SupportHealthCollectors
} from './pelago-support-triage'

/** Structural security invariant: support sessions always expose a frozen empty tool map. */
export const SUPPORT_ZERO_TOOLS: Readonly<Record<string, never>> = Object.freeze({})

const SUPPORT_SYSTEM_PROMPT = [
  'You are the Pelago Zero-Privilege Official Troubleshooting Assistant.',
  'STRUCTURAL INVARIANTS:',
  '1. You have ZERO tools (tools: {}). You cannot execute shell commands, read files, mutate settings, or call external URLs.',
  '2. NEVER request API keys, passwords, tokens, private keys, or recovery codes. Tell users to inspect or update credentials directly inside Settings -> Models -> Model Routing Center or IM Bridge.',
  '3. NEVER suggest piped shell commands (curl|sh), destructive commands, disabling firewalls/OS security, or downloading third-party binaries.',
  '4. Always use official Pelago terminology: "Pelago" and "Model Routing Center" (Chinese: "模型路由中心").',
  '5. Give concise, safe, UI-guided step-by-step troubleshooting instructions matching the user language.'
].join('\n')

export type SupportOnlineCompletionInput = {
  sessionId: string
  ir: ModelFabricIrRequest
  tools: Readonly<Record<string, never>>
}

export type SupportOnlineModelExecutor = (
  input: SupportOnlineCompletionInput
) => Promise<{ ok: true; text: string } | { ok: false; reason: SupportFallbackReason }>

export type PelagoSupportServiceOptions = {
  collectors: SupportHealthCollectors
  executeOnlineModel?: SupportOnlineModelExecutor | null
  now?: () => number
  ttlMs?: number
  maxTurns?: number
  sweepIntervalMs?: number
}

type EphemeralSession = {
  sessionId: string
  locale: SupportLocale
  createdAt: number
  lastActivityAt: number
  messages: SupportSessionMessage[]
  terminatedReason: string | null
}

/** Constructs a structurally zero-tool Model Routing Center IR request for online support turns. */
export function buildZeroPrivilegeSupportIrRequest(params: {
  modelId: string
  messages: readonly SupportSessionMessage[]
  scrubbedHealthSummary?: string
  vaultSecrets: readonly string[]
  locale: SupportLocale
}): { ir: ModelFabricIrRequest; tools: Readonly<Record<string, never>> } {
  const systemParts = [SUPPORT_SYSTEM_PROMPT]
  if (params.scrubbedHealthSummary) {
    const scrubbed = scrubOutboundWithVaultSecrets(params.scrubbedHealthSummary, params.vaultSecrets, {
      locale: params.locale,
      scrubPaths: true
    })
    systemParts.push(`Read-only sanitized Pelago health snapshot:\n${scrubbed.text}`)
  }
  const irMessages = params.messages.slice(-16).map((msg) => ({
    role: msg.role,
    parts: [
      {
        kind: 'text' as const,
        text: scrubOutboundWithVaultSecrets(msg.text, params.vaultSecrets, {
          locale: params.locale,
          scrubPaths: true
        }).text
      }
    ]
  }))
  const ir: ModelFabricIrRequest = {
    model: params.modelId,
    system: systemParts,
    messages: irMessages,
    tools: [],
    toolChoice: { kind: 'none' },
    maxTokens: 1_024,
    temperature: 0.2,
    stream: false
  }
  return { ir, tools: SUPPORT_ZERO_TOOLS }
}

function formatHealthSummaryForPrompt(snapshot: SupportHealthSnapshot): string {
  const lines = [
    `Pelago ${snapshot.appVersion} (${snapshot.platform}/${snapshot.arch})`,
    ...snapshot.subsystems.map((sub) => `- ${sub.id}: ${sub.status} (${sub.summary})`)
  ]
  if (snapshot.triageCards.length > 0) {
    lines.push(`Detected issues: ${snapshot.triageCards.map((c) => c.category).join(', ')}`)
  }
  return lines.join('\n')
}

export class PelagoSupportService {
  private readonly sessions = new Map<string, EphemeralSession>()
  private readonly now: () => number
  private readonly ttlMs: number
  private readonly maxTurns: number
  private readonly sweepIntervalMs: number
  private sweeper: ReturnType<typeof setInterval> | null = null

  constructor(private readonly options: PelagoSupportServiceOptions) {
    this.now = options.now ?? (() => Date.now())
    this.ttlMs = options.ttlMs ?? SUPPORT_SESSION_TTL_MS
    this.maxTurns = options.maxTurns ?? SUPPORT_SESSION_MAX_TURNS
    this.sweepIntervalMs = options.sweepIntervalMs ?? 5 * 60_000
  }

  private ensureSweeper(): void {
    if (this.sweeper || this.sweepIntervalMs <= 0) { return }
    this.sweeper = setInterval(() => this.purgeExpiredSessions(), this.sweepIntervalMs)
    this.sweeper.unref?.()
  }

  purgeExpiredSessions(): number {
    const cutoff = this.now()
    let purged = 0
    for (const [id, session] of this.sessions.entries()) {
      if (cutoff - session.lastActivityAt >= this.ttlMs) {
        this.sessions.delete(id)
        purged += 1
      }
    }
    return purged
  }

  private toInfo(session: EphemeralSession): SupportSessionInfo {
    return {
      sessionId: session.sessionId,
      createdAt: session.createdAt,
      lastActivityAt: session.lastActivityAt,
      expiresAt: session.lastActivityAt + this.ttlMs,
      ttlMs: this.ttlMs,
      turnCount: session.messages.filter((m) => m.role === 'user').length,
      maxTurns: this.maxTurns,
      terminatedReason: session.terminatedReason,
      toolsCount: 0
    }
  }

  createSession(locale: SupportLocale = 'en'): SupportSessionInfo {
    this.purgeExpiredSessions()
    this.ensureSweeper()
    const ts = this.now()
    const session: EphemeralSession = {
      sessionId: `psup_${randomUUID().replace(/-/g, '').slice(0, 14)}`,
      locale,
      createdAt: ts,
      lastActivityAt: ts,
      messages: [],
      terminatedReason: null
    }
    this.sessions.set(session.sessionId, session)
    return this.toInfo(session)
  }

  getSessionInfo(sessionId: string): SupportSessionInfo | null {
    this.purgeExpiredSessions()
    const session = this.sessions.get(sessionId)
    return session ? this.toInfo(session) : null
  }

  destroySession(sessionId: string): boolean {
    return this.sessions.delete(sessionId)
  }

  clearAllSessions(): void {
    this.sessions.clear()
    if (this.sweeper) {
      clearInterval(this.sweeper)
      this.sweeper = null
    }
  }

  getHealthSnapshot(locale: SupportLocale = 'en'): Promise<SupportHealthSnapshot> {
    return collectSupportHealthSnapshot(this.options.collectors, locale)
  }

  async sendMessage(params: {
    sessionId: string
    text: string
    locale?: SupportLocale
    mode?: 'auto' | 'offline'
    includeHealthContext?: boolean
  }): Promise<SupportSendMessageResult> {
    this.purgeExpiredSessions()
    const session = this.sessions.get(params.sessionId)
    if (!session) {
      throw new Error('Support session expired or not found (sessions are 30-minute in-memory only).')
    }
    if (session.terminatedReason) {
      throw new Error(`Support session terminated by local defense layer: ${session.terminatedReason}`)
    }
    if (session.messages.filter((m) => m.role === 'user').length >= this.maxTurns) {
      throw new Error('Support session turn limit reached. Start a new ephemeral session.')
    }

    const locale = params.locale ?? session.locale
    session.locale = locale
    session.lastActivityAt = this.now()

    const vaultSecrets = await this.options.collectors.collectVaultSecrets().catch(() => [])
    const inboundCheck = screenUserSupportInput(params.text, vaultSecrets, locale)
    if (inboundCheck.blocked) {
      return { session: this.toInfo(session), blocked: true, outboundFlags: inboundCheck.flags, inboundFlags: [], reply: null }
    }

    session.messages.push({
      id: `msg_${randomUUID().slice(0, 10)}`,
      role: 'user',
      text: params.text.trim(),
      createdAt: this.now(),
      mode: params.mode === 'offline' ? 'offline' : 'online'
    })

    const snapshot =
      params.includeHealthContext !== false ? await this.getHealthSnapshot(locale).catch(() => null) : null
    let replyText = ''
    let replyMode: 'online' | 'offline' = 'offline'
    let fallbackReason: SupportFallbackReason | undefined
    let triageCards: SupportSessionMessage['triageCards']

    if (params.mode === 'offline') { fallbackReason = 'offline_requested' }
    else if (!this.options.executeOnlineModel) { fallbackReason = 'no_model' }
    else {
      const { ir, tools } = buildZeroPrivilegeSupportIrRequest({
        modelId: 'pelago-support-auto',
        messages: session.messages,
        scrubbedHealthSummary: snapshot ? formatHealthSummaryForPrompt(snapshot) : undefined,
        vaultSecrets,
        locale
      })
      if (ir.tools.length !== 0 || Object.keys(tools).length !== 0) {
        throw new Error('Zero-privilege invariant violated: support sessions must have zero tools.')
      }
      const online = await this.options
        .executeOnlineModel({ sessionId: session.sessionId, ir, tools })
        .catch(() => ({ ok: false as const, reason: 'model_failed' as const }))
      if (online.ok && online.text.trim()) {
        replyText = scrubOutboundWithVaultSecrets(online.text.trim(), vaultSecrets, { locale }).text
        replyMode = 'online'
      } else {
        fallbackReason = online.ok ? 'model_failed' : online.reason
      }
    }

    if (!replyText) {
      const triage = runOfflineDeterministicTriage({ userText: params.text, snapshot, locale })
      replyText = triage.replyText
      triageCards = triage.cards
      replyMode = 'offline'
    }

    const inboundFlags = screenSupportModelInbound(replyText, locale)
    const terminalFlag = inboundFlags.find((f) => f.severity === 'terminate')
    if (terminalFlag) { session.terminatedReason = terminalFlag.reason }

    const reply: SupportSessionMessage = {
      id: `msg_${randomUUID().slice(0, 10)}`,
      role: 'assistant',
      text: replyText,
      createdAt: this.now(),
      mode: replyMode,
      ...(triageCards ? { triageCards } : {}),
      ...(inboundFlags.length > 0 ? { flags: inboundFlags } : {})
    }
    session.messages.push(reply)
    return { session: this.toInfo(session), blocked: false, outboundFlags: [], inboundFlags, reply, ...(fallbackReason ? { fallbackReason } : {}) }
  }

  async buildDiagnosticBundle(params: {
    locale?: SupportLocale
    sessionId?: string
    excludedSectionIds?: readonly string[]
    excludedFieldKeys?: readonly string[]
  }): Promise<SupportDiagnosticBundle> {
    this.purgeExpiredSessions()
    const locale = params.locale ?? 'en'
    const [snapshot, vaultSecrets] = await Promise.all([
      this.getHealthSnapshot(locale),
      this.options.collectors.collectVaultSecrets().catch(() => [])
    ])
    const session = params.sessionId ? this.sessions.get(params.sessionId) : undefined
    return buildSanitizedSupportBundle({
      snapshot,
      locale,
      vaultSecrets,
      sessionMessages: session?.messages,
      excludedSectionIds: params.excludedSectionIds,
      excludedFieldKeys: params.excludedFieldKeys,
      now: this.now()
    })
  }
}

// Email Raw-Material Inbox & Draft-Only Bridge (HARD structural send gate: AI can NEVER autonomously send emails).
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import type {
  EmailDraftRecord,
  EmailInboxItem
} from '../../shared/im-bridge/im-bridge-extended-schemas'
import { readLastGoodJson, writeLastGoodJson } from '../model-fabric/lastgood-json-file'
import { defaultModelFabricDataDir } from '../model-fabric/model-fabric-key-vault'
import { bareEmailAddress, splitQuotedEmailReply } from './email-draft-bridge-quote'
import { assertOutboundAttachmentSafe, assertOutboundTextSafe } from './im-bridge-outbound-dlp'

const EMAIL_STATE_FILENAME = 'pelago-email-draft-inbox.json'
const MAX_INBOX_ITEMS = 200
const MAX_DRAFTS = 200
const HEADER_INJECTION_RE = /[\r\n]/g

export class EmailAutonomousSendBlockedError extends Error {
  readonly code = 'EMAIL_DRAFT_ONLY_GATE' as const

  constructor(
    message = 'Autonomous email sending is structurally disabled. AI employees can only create drafts; a human must review and send externally.'
  ) {
    super(message)
    this.name = 'EmailAutonomousSendBlockedError'
  }
}

type EmailDraftStoreFile = {
  version: 1
  inbox: EmailInboxItem[]
  drafts: EmailDraftRecord[]
}

function validateStoreFile(parsed: unknown): EmailDraftStoreFile | null {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return null
  }
  const rec = parsed as Record<string, unknown>
  if (rec.version !== 1 || !Array.isArray(rec.inbox) || !Array.isArray(rec.drafts)) {
    return null
  }
  return {
    version: 1,
    inbox: rec.inbox as EmailInboxItem[],
    drafts: rec.drafts as EmailDraftRecord[]
  }
}

function sanitizeHeaderValue(value: string): string {
  return value.replace(HEADER_INJECTION_RE, ' ').trim()
}

export type CreateEmailDraftInput = {
  to: readonly string[]
  cc?: readonly string[]
  subject: string
  body: string
  inReplyTo?: string
  sourceEmailId?: string
  actor: 'ai' | 'human'
  attachments?: readonly { fileName: string; bytes: Uint8Array }[]
  secrets?: readonly string[]
}

export type IngestEmailInput = {
  uid?: number
  from: string
  to?: readonly string[]
  subject: string
  body: string
  receivedAt?: number
  messageId?: string
  userAddress?: string
}

export class EmailDraftBridgeService {
  private readonly storePath: string
  private readonly collectSecrets?: () => Promise<string[]>

  constructor(options?: {
    dataDir?: string
    storePath?: string
    collectSecrets?: () => Promise<string[]>
  }) {
    const dir = options?.dataDir ?? defaultModelFabricDataDir()
    this.storePath = options?.storePath ?? join(dir, EMAIL_STATE_FILENAME)
    this.collectSecrets = options?.collectSecrets
  }

  private async readState(): Promise<EmailDraftStoreFile> {
    const read = await readLastGoodJson(this.storePath, validateStoreFile)
    if (read.status === 'missing') {
      return { version: 1, inbox: [], drafts: [] }
    }
    return read.value
  }

  private async writeState(state: EmailDraftStoreFile): Promise<void> {
    await writeLastGoodJson(this.storePath, state, validateStoreFile)
  }

  private async resolveSecrets(extra?: readonly string[]): Promise<string[]> {
    const list = extra ? [...extra] : []
    if (this.collectSecrets) {
      const vaultSecrets = await this.collectSecrets().catch(() => [])
      list.push(...vaultSecrets)
    }
    return [...new Set(list)]
  }

  /** Ingests an inbound email as a raw-material inbox item with EN/ZH reply-quote stripping. */
  async ingestEmail(input: IngestEmailInput): Promise<EmailInboxItem> {
    const state = await this.readState()
    const cleanMsgId = input.messageId?.trim()
    if (cleanMsgId) {
      const existing = state.inbox.find((item) => item.messageId === cleanMsgId)
      if (existing) {
        return existing
      }
    }
    const { fresh, quoted } = splitQuotedEmailReply(input.body)
    const item: EmailInboxItem = {
      id: randomUUID(),
      ...(typeof input.uid === 'number' ? { uid: input.uid } : {}),
      from: bareEmailAddress(input.from) || input.from.trim(),
      to: (input.to ?? []).map((addr) => bareEmailAddress(addr) || addr.trim()).filter(Boolean),
      subject: sanitizeHeaderValue(input.subject || '(no subject)'),
      freshText: fresh,
      quotedText: quoted,
      receivedAt:
        typeof input.receivedAt === 'number' && Number.isFinite(input.receivedAt)
          ? input.receivedAt
          : Date.now(),
      ...(cleanMsgId ? { messageId: cleanMsgId } : {})
    }
    state.inbox = [item, ...state.inbox].slice(0, MAX_INBOX_ITEMS)
    await this.writeState(state)
    return item
  }

  async listInbox(limit = 50): Promise<EmailInboxItem[]> {
    const state = await this.readState()
    return state.inbox.slice(0, Math.max(1, limit))
  }

  async listDrafts(): Promise<EmailDraftRecord[]> {
    const state = await this.readState()
    return state.drafts
  }

  /**
   * Creates a reviewable email draft after mandatory fail-closed outbound DLP inspection.
   * Drafts always carry `canAutoSend: false` and `status: 'draft_pending_human_review'`.
   */
  async createDraft(input: CreateEmailDraftInput): Promise<EmailDraftRecord> {
    const to = input.to.map((addr) => sanitizeHeaderValue(addr)).filter(Boolean)
    const cc = (input.cc ?? []).map((addr) => sanitizeHeaderValue(addr)).filter(Boolean)
    const subject = sanitizeHeaderValue(input.subject)
    const body = input.body.trim()
    if (to.length === 0) {
      throw new Error('At least one recipient is required to create an email draft.')
    }
    if (!subject || !body) {
      throw new Error('Email draft subject and body cannot be empty.')
    }

    const secrets = await this.resolveSecrets(input.secrets)
    assertOutboundTextSafe(to.join(', '), secrets, 'email draft recipients')
    if (cc.length > 0) {
      assertOutboundTextSafe(cc.join(', '), secrets, 'email draft cc')
    }
    assertOutboundTextSafe(subject, secrets, 'email draft subject')
    assertOutboundTextSafe(body, secrets, 'email draft body')
    for (const att of input.attachments ?? []) {
      assertOutboundAttachmentSafe(att.bytes, att.fileName, secrets)
    }

    const now = Date.now()
    const draft: EmailDraftRecord = {
      id: randomUUID(),
      to,
      ...(cc.length > 0 ? { cc } : {}),
      subject,
      body,
      ...(input.inReplyTo?.trim() ? { inReplyTo: sanitizeHeaderValue(input.inReplyTo) } : {}),
      ...(input.sourceEmailId?.trim() ? { sourceEmailId: input.sourceEmailId.trim() } : {}),
      createdBy: input.actor,
      status: 'draft_pending_human_review',
      canAutoSend: false,
      createdAt: now,
      updatedAt: now
    }
    const state = await this.readState()
    state.drafts = [draft, ...state.drafts].slice(0, MAX_DRAFTS)
    await this.writeState(state)
    return draft
  }

  async deleteDraft(draftId: string): Promise<boolean> {
    const state = await this.readState()
    const before = state.drafts.length
    state.drafts = state.drafts.filter((d) => d.id !== draftId)
    if (state.drafts.length === before) {
      return false
    }
    await this.writeState(state)
    return true
  }

  /**
   * HARD STRUCTURAL SEND GATE:
   * Pelago's Email bridge intentionally omits SMTP autonomous transmission.
   * Any attempt to autonomously send a draft is unconditionally rejected.
   */
  sendDraft(_draftId: string, _options?: { actor?: 'ai' | 'human' }): never {
    throw new EmailAutonomousSendBlockedError()
  }

  /** Exports a draft as an RFC-5322 `.eml` file (`X-Unsent: 1`) for human review & manual send. */
  async exportDraftAsEml(draftId: string, extraSecrets?: readonly string[]): Promise<string> {
    const state = await this.readState()
    const draft = state.drafts.find((d) => d.id === draftId)
    if (!draft) {
      throw new Error(`Email draft not found: ${draftId}`)
    }
    const secrets = await this.resolveSecrets(extraSecrets)
    assertOutboundTextSafe(draft.subject, secrets, 'email draft export subject')
    assertOutboundTextSafe(draft.body, secrets, 'email draft export body')

    draft.status = 'exported'
    draft.updatedAt = Date.now()
    await this.writeState(state)

    const lines = [
      'X-Unsent: 1',
      `To: ${draft.to.join(', ')}`,
      ...(draft.cc && draft.cc.length > 0 ? [`Cc: ${draft.cc.join(', ')}`] : []),
      ...(draft.inReplyTo ? [`In-Reply-To: ${draft.inReplyTo}`] : []),
      `Subject: ${draft.subject}`,
      'Content-Type: text/plain; charset=utf-8',
      '',
      draft.body
    ]
    return lines.join('\r\n')
  }
}

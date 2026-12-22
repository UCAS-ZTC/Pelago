// Crash-safe atomic JSON state persistence for IM approval callbacks/cards and Telegram update offset.
import { dirname, join } from 'node:path'
import { hasForbiddenJsonKey } from '../../shared/ztc-events/ztc-json-path-evaluator'
import {
  normalizeFileQueueKey,
  readLastGoodJson,
  writeLastGoodJson
} from '../model-fabric/lastgood-json-file'
import type { TrackedImApprovalRecord } from './im-bridge-approval-tracking'
import type { StoredImCallbackEntry } from './im-bridge-callback-registry'

const APPROVALS_STATE_FILENAME = 'pelago-im-bridge-approvals-state.json'
const TELEGRAM_OFFSET_FILENAME = 'pelago-im-bridge-telegram-state.json'
const MAX_STORED_CALLBACKS = 2048
const MAX_STORED_TRACKED = 512
const fileQueues = new Map<string, Promise<unknown>>()

export function defaultImBridgeApprovalsStatePath(configPath: string): string {
  return join(dirname(configPath), APPROVALS_STATE_FILENAME)
}

export function defaultImBridgeTelegramOffsetPath(configPath: string): string {
  return join(dirname(configPath), TELEGRAM_OFFSET_FILENAME)
}

function runKeyedOp<T>(filePath: string, task: () => Promise<T>): Promise<T> {
  const key = normalizeFileQueueKey(filePath)
  const prior = fileQueues.get(key) ?? Promise.resolve()
  const run = prior.then(task, task)
  const settled = run.then(
    () => undefined,
    () => undefined
  )
  fileQueues.set(key, settled)
  void settled.then(() => {
    if (fileQueues.get(key) === settled) {
      fileQueues.delete(key)
    }
  })
  return run
}

export type ImApprovalStateSnapshot = {
  version: 1
  callbacks: StoredImCallbackEntry[]
  tracked: TrackedImApprovalRecord[]
}

function isValidCallbackEntry(raw: unknown): raw is StoredImCallbackEntry {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return false
  }
  const o = raw as Record<string, unknown>
  if (
    typeof o.token !== 'string' ||
    !o.token ||
    (o.channel !== 'feishu' && o.channel !== 'telegram') ||
    typeof o.ownerUserId !== 'string' ||
    typeof o.targetKey !== 'string' ||
    typeof o.expiresAt !== 'number' ||
    !Number.isFinite(o.expiresAt)
  ) {
    return false
  }
  if (o.targetKind === 'governance') {
    return (
      typeof o.proposalId === 'string' && (o.decision === 'approved' || o.decision === 'rejected')
    )
  }
  if (o.targetKind === 'governance_retry_note') {
    return typeof o.proposalId === 'string' && typeof o.runId === 'string'
  }
  if (o.targetKind === 'inline_approval') {
    return (
      typeof o.sessionId === 'string' &&
      typeof o.itemId === 'string' &&
      typeof o.actionLabel === 'string'
    )
  }
  if (o.targetKind === 'inline_question' || o.targetKind === 'inline_question_toggle') {
    return (
      typeof o.sessionId === 'string' &&
      typeof o.itemId === 'string' &&
      typeof o.questionId === 'string' &&
      typeof o.optionId === 'string' &&
      typeof o.actionLabel === 'string'
    )
  }
  if (o.targetKind === 'inline_question_submit' || o.targetKind === 'inline_question_text') {
    return (
      typeof o.sessionId === 'string' &&
      typeof o.itemId === 'string' &&
      typeof o.questionId === 'string'
    )
  }
  if (o.targetKind === 'inline_question_cancel') {
    return typeof o.sessionId === 'string' && typeof o.itemId === 'string'
  }
  return false
}

function isValidTrackedRecord(raw: unknown): raw is TrackedImApprovalRecord {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return false
  }
  const o = raw as Record<string, unknown>
  if (
    typeof o.targetKey !== 'string' ||
    !o.targetKey ||
    !o.snapshotCard ||
    typeof o.snapshotCard !== 'object' ||
    !Array.isArray(o.messages)
  ) {
    return false
  }
  return o.messages.every((m) => {
    if (!m || typeof m !== 'object' || Array.isArray(m)) {
      return false
    }
    const msg = m as Record<string, unknown>
    return (
      (msg.channel === 'feishu' || msg.channel === 'telegram') &&
      typeof msg.dmChatId === 'string' &&
      typeof msg.messageId === 'string'
    )
  })
}

function validateApprovalStateSnapshot(raw: unknown): ImApprovalStateSnapshot | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || hasForbiddenJsonKey(raw)) {
    return null
  }
  const obj = raw as Record<string, unknown>
  if (obj.version !== 1 || !Array.isArray(obj.callbacks) || !Array.isArray(obj.tracked)) {
    return null
  }
  return {
    version: 1,
    callbacks: obj.callbacks.filter(isValidCallbackEntry).slice(-MAX_STORED_CALLBACKS),
    tracked: obj.tracked.filter(isValidTrackedRecord).slice(-MAX_STORED_TRACKED)
  }
}

export type ImBridgeApprovalStateStore = {
  load: (now?: number) => Promise<ImApprovalStateSnapshot>
  save: (snapshot: ImApprovalStateSnapshot) => Promise<void>
}

export function createImBridgeApprovalStateStore(filePath: string): ImBridgeApprovalStateStore {
  return {
    load: (now = Date.now()) =>
      runKeyedOp(filePath, async () => {
        const res = await readLastGoodJson(filePath, validateApprovalStateSnapshot).catch(
          () => null
        )
        if (!res || res.status === 'missing') {
          return { version: 1, callbacks: [], tracked: [] }
        }
        const liveCallbacks = res.value.callbacks.filter((c) => c.expiresAt > now)
        const liveKeys = new Set(liveCallbacks.map((c) => c.targetKey))
        // Keep tracked handles with live callbacks OR zero-button cards (e.g. desktopOnly / free-text prompts).
        const liveTracked = res.value.tracked.filter(
          (t) => liveKeys.has(t.targetKey) || t.snapshotCard.actions.length === 0
        )
        return { version: 1, callbacks: liveCallbacks, tracked: liveTracked }
      }),
    save: (snapshot) =>
      runKeyedOp(filePath, async () => {
        const now = Date.now()
        const liveCallbacks = snapshot.callbacks
          .filter((c) => c.expiresAt > now)
          .slice(-MAX_STORED_CALLBACKS)
        const payload: ImApprovalStateSnapshot = {
          version: 1,
          callbacks: liveCallbacks,
          tracked: snapshot.tracked.slice(-MAX_STORED_TRACKED)
        }
        await writeLastGoodJson(filePath, payload, validateApprovalStateSnapshot, {
          ownerTag: 'pelago-im-approvals'
        })
      })
  }
}

type TelegramOffsetSnapshot = {
  version: 1
  tokenHash: string
  offset: number
}

function validateTelegramOffsetSnapshot(raw: unknown): TelegramOffsetSnapshot | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || hasForbiddenJsonKey(raw)) {
    return null
  }
  const obj = raw as Record<string, unknown>
  if (
    obj.version !== 1 ||
    typeof obj.tokenHash !== 'string' ||
    typeof obj.offset !== 'number' ||
    !Number.isInteger(obj.offset) ||
    obj.offset < 0
  ) {
    return null
  }
  return { version: 1, tokenHash: obj.tokenHash, offset: obj.offset }
}

export type TelegramOffsetStore = {
  load: (tokenHash: string) => Promise<number>
  save: (tokenHash: string, offset: number) => Promise<void>
}

export function createTelegramOffsetStore(filePath: string): TelegramOffsetStore {
  return {
    load: (tokenHash) =>
      runKeyedOp(filePath, async () => {
        const res = await readLastGoodJson(filePath, validateTelegramOffsetSnapshot).catch(
          () => null
        )
        if (!res || res.status === 'missing' || res.value.tokenHash !== tokenHash) {
          return 0
        }
        return res.value.offset
      }),
    save: (tokenHash, offset) =>
      runKeyedOp(filePath, async () => {
        if (!Number.isInteger(offset) || offset < 0) {
          return
        }
        await writeLastGoodJson(
          filePath,
          { version: 1, tokenHash, offset },
          validateTelegramOffsetSnapshot,
          { ownerTag: 'pelago-im-tg-offset' }
        )
      })
  }
}

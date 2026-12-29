// 1-click audit rollback handler for governed `_shared/MEMORY.md`, shared topics, and provenance links.
import {
  applyBotMemoryChange,
  botMemoryChange,
  botMemoryLineKey,
  onlyBotMemoryFactsChanged,
  parseBotMemoryFacts
} from '../../../shared/bot-memory-lines'
import type { PelagoGovernanceAuditRecord } from '../../../shared/ztc-bots/pelago-governance-contract'
import {
  isValidZtcSharedTopicName,
  ZTC_SHARED_MEMORY_BOT_ID
} from '../../../shared/ztc-bots/ztc-shared-bot-contract'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { InvalidArgumentError } from '../../runtime/rpc/core'
import { botsRootFolder } from '../bot-home'
import { hashMemoryFactText } from '../pelago-artifacts/pelago-artifacts-rows'
import {
  deleteZtcSharedTopic,
  ensureZtcSharedBotFolder,
  serializedZtcSharedMemoryOp,
  serializedZtcTopicOp,
  writeZtcSharedTopic
} from '../ztc-shared/ztc-shared-bot-store'
import {
  MAX_ZTC_SHARED_MEMORY_BYTES,
  readSafeZtcSharedFile,
  writeSafeZtcSharedFile
} from '../ztc-shared/ztc-shared-safe-fs'

const MAX_TOPIC_CONTENT_LEN = 200_000
const MAX_AUDIT_JSON_CHARS = 1_000_000

function parseJsonRecord(raw: string | null): Record<string, unknown> {
  if (!raw || raw.length > MAX_AUDIT_JSON_CHARS) {
    return {}
  }
  try {
    const parsed: unknown = JSON.parse(raw)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {}
  } catch {
    return {}
  }
}

function extractSharedProvenanceFactText(after: Record<string, unknown>): string | null {
  const provenance =
    after.provenance && typeof after.provenance === 'object' && !Array.isArray(after.provenance)
      ? (after.provenance as Record<string, unknown>)
      : null
  if (
    provenance?.scopeKey === 'shared' &&
    typeof provenance.factText === 'string' &&
    provenance.factText.trim().length > 0
  ) {
    return provenance.factText.trim()
  }
  return null
}

type RestorableProvenance = {
  factText: string
  artifactId: string
  spanIds?: string[]
}

function extractRestorableProvenance(before: Record<string, unknown>): RestorableProvenance[] {
  const raw = before.provenance
  const items = Array.isArray(raw) ? raw : raw && typeof raw === 'object' ? [raw] : []
  const out: RestorableProvenance[] = []
  for (const item of items) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      continue
    }
    const rec = item as Record<string, unknown>
    const factText = typeof rec.factText === 'string' ? rec.factText.trim() : ''
    const artifactId = typeof rec.artifactId === 'string' ? rec.artifactId.trim() : ''
    if (!factText || !artifactId) {
      continue
    }
    const spanIds = Array.isArray(rec.spanIds)
      ? rec.spanIds.filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
      : undefined
    out.push({ factText, artifactId, ...(spanIds && spanIds.length > 0 ? { spanIds } : {}) })
  }
  return out
}

function normalizeKey(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}

/** The current text without what this change did to it; what others wrote since then stays. */
export function rolledBackMemoryText(
  current: string,
  change: { before: string; after: string }
): string {
  return computeConcurrentSafeRollbackMemory(current, change.before, { memory: change.after }, null)
}

function computeConcurrentSafeRollbackMemory(
  currentText: string,
  beforeMemory: string,
  after: Record<string, unknown>,
  linkedFactText: string | null
): string {
  if (typeof after.memory === 'string') {
    if (currentText === after.memory) {
      return beforeMemory
    }
    const forward = botMemoryChange(beforeMemory, after.memory)
    const later = botMemoryChange(after.memory, currentText)
    const factsOnly = onlyBotMemoryFactsChanged(beforeMemory, after.memory)
    if (factsOnly && forward.added.length + forward.removed.length > 0) {
      return applyBotMemoryChange(currentText, {
        added: forward.removed,
        removed: forward.added
      })
    }
    if (later.added.length > 0) {
      return applyBotMemoryChange(beforeMemory, { added: later.added, removed: [] })
    }
    return beforeMemory
  }

  const diffSinceBefore = botMemoryChange(beforeMemory, currentText)
  if (diffSinceBefore.added.length === 0) {
    return beforeMemory
  }
  const auditAddedKeys = new Set<string>()
  if (after.forgot !== true) {
    for (const candidate of [after.line, after.text, linkedFactText]) {
      if (typeof candidate !== 'string' || !candidate.trim()) {
        continue
      }
      for (const parsed of parseBotMemoryFacts(candidate)) {
        auditAddedKeys.add(normalizeKey(parsed.text))
      }
      for (const parsed of parseBotMemoryFacts(`- ${candidate.trim().replace(/^[-*]\s+/, '')}`)) {
        auditAddedKeys.add(normalizeKey(parsed.text))
      }
    }
  }
  const concurrentAdditions = diffSinceBefore.added.filter((entry) => {
    const key = botMemoryLineKey(entry)
    return key !== null && !auditAddedKeys.has(key)
  })
  return concurrentAdditions.length > 0
    ? applyBotMemoryChange(beforeMemory, { added: concurrentAdditions, removed: [] })
    : beforeMemory
}

/** Reverts a previous `shared_memory.edit` or `shared_memory.undo` audit record safely and losslessly. */
export async function rollbackSharedMemoryAudit(
  runtime: OrcaRuntimeService,
  audit: PelagoGovernanceAuditRecord,
  before: Record<string, unknown>,
  botsRoot: string = botsRootFolder()
): Promise<void> {
  // 1. Shared topic document rollback (`_shared/memory/<name>.md`)
  if (typeof before.name === 'string') {
    const name = before.name.trim()
    if (!isValidZtcSharedTopicName(name)) {
      throw new InvalidArgumentError(`Invalid shared topic name in audit snapshot: ${name}`)
    }
    const prevContent = before.content
    if (prevContent !== null && typeof prevContent !== 'string') {
      throw new InvalidArgumentError('Invalid shared topic snapshot content for rollback.')
    }
    if (typeof prevContent === 'string' && prevContent.length > MAX_TOPIC_CONTENT_LEN) {
      throw new InvalidArgumentError('Shared topic rollback snapshot exceeds maximum length.')
    }
    await serializedZtcTopicOp(name, async () => {
      await (prevContent === null
        ? deleteZtcSharedTopic(name, botsRoot)
        : writeZtcSharedTopic(name, prevContent, undefined, botsRoot))
    })
    return
  }

  const after = parseJsonRecord(audit.afterJson)
  const linkedFactText = extractSharedProvenanceFactText(after)
  const beforeProvenances = extractRestorableProvenance(before)

  // 2. Concurrent-safe `_shared/MEMORY.md` rollback under shared serialization lock
  if (typeof before.memory === 'string') {
    if (before.memory.length > MAX_ZTC_SHARED_MEMORY_BYTES) {
      throw new InvalidArgumentError('Shared memory rollback snapshot exceeds maximum length.')
    }
    runtime.bots.assertEnabled()
    const beforeMemory = before.memory
    await serializedZtcSharedMemoryOp(async () => {
      const folder = await ensureZtcSharedBotFolder(undefined, botsRoot)
      const liveText = (await readSafeZtcSharedFile('MEMORY.md', botsRoot)) ?? ''
      const targetMemory = computeConcurrentSafeRollbackMemory(
        liveText,
        beforeMemory,
        after,
        linkedFactText
      )
      const { beforeText } = await runtime.bots.memory.restoreExact(
        ZTC_SHARED_MEMORY_BOT_ID,
        folder,
        { kind: 'owner' },
        targetMemory,
        {
          readCurrent: () => readSafeZtcSharedFile('MEMORY.md', botsRoot),
          writeExact: (text) => writeSafeZtcSharedFile('MEMORY.md', text, botsRoot)
        }
      )
      const currentFacts = parseBotMemoryFacts(beforeText).map((fact) => fact.text)
      const restoredFacts = parseBotMemoryFacts(targetMemory).map((fact) => fact.text)
      const restoredSet = new Set(restoredFacts)
      const restoredHashes = new Set(restoredFacts.map((text) => hashMemoryFactText(text)))
      const toUnlink = new Set(currentFacts.filter((text) => !restoredSet.has(text)))
      if (linkedFactText) {
        toUnlink.add(linkedFactText)
      }
      if (toUnlink.size > 0) {
        await Promise.all(
          [...toUnlink].map((text) =>
            runtime.pelagoArtifacts.unlinkMemoryProvenance('shared', text).catch(() => false)
          )
        )
      }
      if (
        beforeProvenances.length > 0 &&
        typeof runtime.pelagoArtifacts?.linkMemoryProvenance === 'function'
      ) {
        await Promise.all(
          beforeProvenances
            .filter((snap) => restoredHashes.has(hashMemoryFactText(snap.factText)))
            .map((snap) =>
              runtime.pelagoArtifacts
                .linkMemoryProvenance({
                  scopeKey: 'shared',
                  factText: snap.factText,
                  artifactId: snap.artifactId,
                  spanIds: snap.spanIds
                })
                .catch(() => null)
            )
        )
      }
    })
    return
  }

  // 3. Provenance-link rollback (`op: 'link_provenance'`)
  if (linkedFactText) {
    await serializedZtcSharedMemoryOp(async () => {
      await runtime.pelagoArtifacts.unlinkMemoryProvenance('shared', linkedFactText)
    })
    return
  }

  throw new InvalidArgumentError('No previous shared memory snapshot available to roll back.')
}

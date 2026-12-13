// 1-click audit rollback handler for governed `_shared/MEMORY.md`, shared topics, and provenance links.
import { parseBotMemoryFacts } from '../../../shared/bot-memory-lines'
import type { PelagoGovernanceAuditRecord } from '../../../shared/ztc-bots/pelago-governance-contract'
import {
  isValidZtcSharedTopicName,
  ZTC_SHARED_MEMORY_BOT_ID
} from '../../../shared/ztc-bots/ztc-shared-bot-contract'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { InvalidArgumentError } from '../../runtime/rpc/core'
import { botsRootFolder } from '../bot-home'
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

  // 2. Full lossless `_shared/MEMORY.md` snapshot rollback under shared serialization lock
  if (typeof before.memory === 'string') {
    if (before.memory.length > MAX_ZTC_SHARED_MEMORY_BYTES) {
      throw new InvalidArgumentError('Shared memory rollback snapshot exceeds maximum length.')
    }
    runtime.bots.assertEnabled()
    const targetMemory = before.memory
    await serializedZtcSharedMemoryOp(async () => {
      const folder = await ensureZtcSharedBotFolder(undefined, botsRoot)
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
      const restoredSet = new Set(parseBotMemoryFacts(targetMemory).map((fact) => fact.text))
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

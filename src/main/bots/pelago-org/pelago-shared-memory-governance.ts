// Applies owner-approved `shared_memory.edit` / `shared_memory.undo` governance proposals safely.
import { parseBotMemoryFacts } from '../../../shared/bot-memory-lines'
import {
  isValidZtcSharedTopicName,
  ZTC_SHARED_MEMORY_BOT_ID
} from '../../../shared/ztc-bots/ztc-shared-bot-contract'
import { keptMemoryNotes } from '../../../shared/ztc-bots/pelago-memory-notes'
import { PELAGO_ARTIFACT_ID_PATTERN } from '../../../shared/ztc-bots/pelago-verified-artifact-contract'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { InvalidArgumentError } from '../../runtime/rpc/core'
import {
  boundedBeforeMemoryJson,
  snapshotSharedProvenanceForFacts,
  type SharedProvenanceSnapshot
} from './pelago-shared-memory-provenance-snap'
import { exactMemoryFact } from './pelago-memory-forget-match'
import { addNotesToSharedMemory } from './pelago-shared-memory-notes'
import { assertNoSecretsInStagedWrite } from './pelago-subordinate-fs-safe'
import {
  addZtcSharedMemoryFact,
  deleteZtcSharedTopic,
  editZtcSharedMemoryFact,
  ensureZtcSharedBotFolder,
  readZtcSharedSnapshot,
  readZtcSharedTopic,
  serializedZtcSharedMemoryOp,
  serializedZtcTopicOp,
  writeZtcSharedTopic
} from '../ztc-shared/ztc-shared-bot-store'
import { MAX_ZTC_SHARED_MEMORY_BYTES } from '../ztc-shared/ztc-shared-safe-fs'

const MAX_FACT_LEN = 2_000
/** A fact with its date and source in front and behind. */
const MAX_FORGET_LINE_LEN = 2_200
const MAX_TOPIC_CONTENT_LEN = 200_000

export type SharedMemoryProposalResult = {
  beforeJson: string | null
  afterJson: string | null
  auditTargetId: string
}

export async function applyApprovedSharedMemoryProposal(
  runtime: OrcaRuntimeService,
  action: 'shared_memory.edit' | 'shared_memory.undo',
  targetId: string,
  payload: Record<string, unknown>
): Promise<SharedMemoryProposalResult> {
  if (action === 'shared_memory.undo') {
    runtime.bots.assertEnabled()
    const id = typeof payload.id === 'string' ? payload.id.trim() : ''
    if (!id || id.length > 128) {
      throw new InvalidArgumentError('Invalid shared memory undo proposal: missing history id.')
    }
    return serializedZtcSharedMemoryOp(async () => {
      const beforeSnap = await readZtcSharedSnapshot()
      const beforeFacts = parseBotMemoryFacts(beforeSnap.memory).map((f) => f.text)
      const folder = await ensureZtcSharedBotFolder()
      const undone = await runtime.bots.memory.undo(ZTC_SHARED_MEMORY_BOT_ID, folder, id)
      const afterSnap = await readZtcSharedSnapshot()
      let removedProvenance: SharedProvenanceSnapshot[] = []
      if (undone) {
        const afterSet = new Set(parseBotMemoryFacts(afterSnap.memory).map((f) => f.text))
        const removed = beforeFacts.filter((text) => !afterSet.has(text))
        removedProvenance = await snapshotSharedProvenanceForFacts(runtime, removed)
        await Promise.all(
          removed.map((text) =>
            runtime.pelagoArtifacts.unlinkMemoryProvenance('shared', text).catch(() => false)
          )
        )
      }
      return {
        beforeJson: boundedBeforeMemoryJson(beforeSnap.memory, removedProvenance),
        afterJson: JSON.stringify({
          undone,
          id,
          ...(afterSnap.memory.length <= MAX_ZTC_SHARED_MEMORY_BYTES
            ? { memory: afterSnap.memory }
            : {})
        }),
        auditTargetId: targetId || '_shared/MEMORY.md'
      }
    })
  }

  const op = typeof payload.op === 'string' ? payload.op : 'edit'
  if (op === 'topic_write') {
    const name = typeof payload.name === 'string' ? payload.name.trim() : ''
    const content = typeof payload.content === 'string' ? payload.content : ''
    if (!isValidZtcSharedTopicName(name)) {
      throw new InvalidArgumentError('Invalid topic filename in proposal.')
    }
    if (content.length > MAX_TOPIC_CONTENT_LEN) {
      throw new InvalidArgumentError('Topic content exceeds maximum length.')
    }
    await assertNoSecretsInStagedWrite(content, `_shared/memory/${name}`)
    return serializedZtcTopicOp(name, async () => {
      const prev = await readZtcSharedTopic(name)
      await writeZtcSharedTopic(name, content)
      return {
        beforeJson: JSON.stringify({ name, content: prev }),
        afterJson: JSON.stringify({ name, content }),
        auditTargetId: `_shared/memory/${name}`
      }
    })
  }

  if (op === 'topic_delete') {
    const name = typeof payload.name === 'string' ? payload.name.trim() : ''
    if (!isValidZtcSharedTopicName(name)) {
      throw new InvalidArgumentError('Invalid topic filename in proposal.')
    }
    return serializedZtcTopicOp(name, async () => {
      const prev = await readZtcSharedTopic(name)
      const res = await deleteZtcSharedTopic(name)
      return {
        beforeJson: JSON.stringify({ name, content: prev }),
        afterJson: JSON.stringify({ name, deleted: res.deleted }),
        auditTargetId: `_shared/memory/${name}`
      }
    })
  }

  if (op === 'link_provenance') {
    const artifactId = typeof payload.artifactId === 'string' ? payload.artifactId.trim() : ''
    const factText = typeof payload.factText === 'string' ? payload.factText.trim() : ''
    const spanIds = Array.isArray(payload.spanIds)
      ? payload.spanIds
          .filter((s): s is string => typeof s === 'string' && s.length <= 64)
          .slice(0, 50)
      : undefined
    if (
      !PELAGO_ARTIFACT_ID_PATTERN.test(artifactId) ||
      !factText ||
      factText.length > MAX_FACT_LEN
    ) {
      throw new InvalidArgumentError('Invalid shared memory provenance proposal payload.')
    }
    await assertNoSecretsInStagedWrite(factText, '_shared/MEMORY.md')
    const linked = await runtime.pelagoArtifacts.linkMemoryProvenance({
      scopeKey: 'shared',
      factText,
      artifactId,
      spanIds
    })
    if (!linked) {
      throw new InvalidArgumentError(`Verified artifact not found: ${artifactId}`)
    }
    return {
      beforeJson: null,
      afterJson: JSON.stringify({
        provenance: { ...linked, scopeKey: 'shared', factText }
      }),
      auditTargetId: `_shared/MEMORY.md`
    }
  }

  runtime.bots.assertEnabled()
  return serializedZtcSharedMemoryOp(async () => {
    const beforeSnap = await readZtcSharedSnapshot()
    const notes = keptMemoryNotes(payload)
    if (op === 'add' && notes.length > 0) {
      return addNotesToSharedMemory(runtime, beforeSnap.memory, notes)
    }
    if (op === 'add') {
      const text = typeof payload.text === 'string' ? payload.text.trim() : ''
      const sourceLabel =
        typeof payload.sourceLabel === 'string' && payload.sourceLabel.trim()
          ? payload.sourceLabel.trim().slice(0, 64)
          : undefined
      if (!text || text.length > MAX_FACT_LEN) {
        throw new InvalidArgumentError('Invalid shared memory add proposal: missing text.')
      }
      await assertNoSecretsInStagedWrite(`${text}\n${sourceLabel ?? ''}`, '_shared/MEMORY.md')
      const evidence =
        payload.evidence && typeof payload.evidence === 'object'
          ? (payload.evidence as Record<string, unknown>)
          : null
      const artifactId =
        typeof evidence?.artifactId === 'string' ? evidence.artifactId.trim() : undefined
      const spanIds = Array.isArray(evidence?.spanIds)
        ? evidence.spanIds
            .filter((s): s is string => typeof s === 'string' && s.length <= 64)
            .slice(0, 50)
        : undefined
      if (artifactId) {
        if (!PELAGO_ARTIFACT_ID_PATTERN.test(artifactId)) {
          throw new InvalidArgumentError('Invalid artifactId in shared memory add proposal.')
        }
        const artifact = await runtime.pelagoArtifacts.get(artifactId, false)
        if (!artifact) {
          throw new InvalidArgumentError(`Verified artifact not found or expired: ${artifactId}`)
        }
        if (spanIds && spanIds.length > 0) {
          const validIds = new Set(artifact.spans.map((s) => s.spanId))
          if (spanIds.some((id) => !validIds.has(id))) {
            throw new InvalidArgumentError('Invalid spanId in shared memory add proposal.')
          }
        }
      }
      const result = await addZtcSharedMemoryFact(runtime.bots.memory, {
        text,
        sourceLabel,
        by: { kind: 'owner' }
      })
      let linkedProvenance: { scopeKey: 'shared'; factText: string; artifactId: string } | undefined
      if (artifactId) {
        const canonicalFact =
          parseBotMemoryFacts(result.line)[0]?.text ??
          parseBotMemoryFacts(`- ${result.line.trim().replace(/^[-*]\s+/, '')}`)[0]?.text ??
          text
        await runtime.pelagoArtifacts.linkMemoryProvenance({
          scopeKey: 'shared',
          factText: canonicalFact,
          artifactId,
          spanIds
        })
        linkedProvenance = { scopeKey: 'shared', factText: canonicalFact, artifactId }
      }
      const afterSnap = await readZtcSharedSnapshot().catch(() => null)
      runtime.notifyBotsChanged?.({ kinds: ['settings'] })
      return {
        beforeJson: boundedBeforeMemoryJson(beforeSnap.memory),
        afterJson: JSON.stringify({
          text,
          sourceLabel: sourceLabel ?? null,
          ...result,
          ...(afterSnap && afterSnap.memory.length <= MAX_ZTC_SHARED_MEMORY_BYTES
            ? { memory: afterSnap.memory }
            : {}),
          ...(linkedProvenance ? { provenance: linkedProvenance } : {})
        }),
        auditTargetId: '_shared/MEMORY.md'
      }
    }

    if (op === 'forget') {
      const fact = typeof payload.fact === 'string' ? payload.fact.trim() : ''
      if (!fact || fact.length > MAX_FORGET_LINE_LEN) {
        throw new InvalidArgumentError('Invalid shared memory forget proposal: missing fact.')
      }
      // Only what the sheet says in full; a part of it was settled before it was asked.
      const canonical =
        exactMemoryFact(beforeSnap.memory, fact)?.text ??
        parseBotMemoryFacts(`- ${fact.replace(/^[-*]\s+/, '')}`)[0]?.text ??
        fact
      const beforeProvenance = await snapshotSharedProvenanceForFacts(runtime, [canonical, fact])
      const folder = await ensureZtcSharedBotFolder()
      const forgot = await runtime.bots.memory.forget(ZTC_SHARED_MEMORY_BOT_ID, folder, fact, {
        kind: 'owner'
      })
      if (forgot) {
        await runtime.pelagoArtifacts.unlinkMemoryProvenance('shared', canonical).catch(() => false)
      }
      const afterSnap = await readZtcSharedSnapshot().catch(() => null)
      runtime.notifyBotsChanged?.({ kinds: ['settings'] })
      return {
        beforeJson: boundedBeforeMemoryJson(beforeSnap.memory, forgot ? beforeProvenance : []),
        afterJson: JSON.stringify({
          forgot,
          fact,
          ...(afterSnap && afterSnap.memory.length <= MAX_ZTC_SHARED_MEMORY_BYTES
            ? { memory: afterSnap.memory }
            : {})
        }),
        auditTargetId: '_shared/MEMORY.md'
      }
    }

    // Default op: 'edit'
    const fact = typeof payload.fact === 'string' ? payload.fact : undefined
    const text = typeof payload.text === 'string' ? payload.text : ''
    if ((fact === undefined && text.trim() === '') || text.length > MAX_FACT_LEN) {
      throw new InvalidArgumentError('Invalid shared memory edit proposal payload.')
    }
    if (fact !== undefined && fact.length > MAX_FACT_LEN) {
      throw new InvalidArgumentError('Invalid shared memory edit target fact.')
    }
    await assertNoSecretsInStagedWrite(text, '_shared/MEMORY.md')
    const willReword = fact !== undefined && fact.trim() !== text.trim()
    const beforeProvenance = willReword
      ? await snapshotSharedProvenanceForFacts(runtime, [fact])
      : []
    const result = await editZtcSharedMemoryFact(runtime.bots.memory, { fact, text })
    if (willReword) {
      await runtime.pelagoArtifacts.unlinkMemoryProvenance('shared', fact).catch(() => false)
    }
    const afterSnap = await readZtcSharedSnapshot().catch(() => null)
    return {
      beforeJson: boundedBeforeMemoryJson(beforeSnap.memory, beforeProvenance),
      afterJson: JSON.stringify({
        fact: fact ?? null,
        text,
        ...result,
        ...(afterSnap && afterSnap.memory.length <= MAX_ZTC_SHARED_MEMORY_BYTES
          ? { memory: afterSnap.memory }
          : {})
      }),
      auditTargetId: '_shared/MEMORY.md'
    }
  })
}

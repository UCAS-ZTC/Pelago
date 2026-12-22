// Anti-spam deduplication and governed proposal persistence for Combat Memory Consolidation.
import { parseBotMemoryFacts } from '../../../shared/bot-memory-lines'
import type { Bot } from '../../../shared/bot-types'
import type { PelagoDepartmentRecord } from '../../../shared/ztc-bots/pelago-department-schema'
import type { PelagoGovernanceProposalRecord } from '../../../shared/ztc-bots/pelago-governance-contract'
import { scrubDirectToolText } from '../../pelago-direct/pelago-direct-output-sanitizer'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { sanitizeUntrustedSubrunText } from '../pelago-model-routing/pelago-model-subrun-io'
import {
  COMBAT_MEMORY_BIDI_RE,
  containsCombatMemorySecret,
  extractProposalMemoryText,
  isDuplicateMemoryFact,
  type CombatMemoryCandidate
} from './pelago-combat-memory-dedup'

const MAX_SUGGESTIONS_PER_RUN = 3
const REJECTED_COOLDOWN_MS = 30 * 24 * 60 * 60 * 1000

export async function persistDedupedCombatMemoryProposals(input: {
  runtime: OrcaRuntimeService
  now: number
  mode: 'manual' | 'nightly' | 'daytime_catchup'
  authorBot: Bot | null
  candidates: readonly CombatMemoryCandidate[]
  sharedMemoryText: string
  deptMemoryPreviews: ReadonlyMap<string, string>
  departments: readonly PelagoDepartmentRecord[]
  pendingProposals: readonly PelagoGovernanceProposalRecord[]
  rejectedProposals: readonly PelagoGovernanceProposalRecord[]
  secrets: readonly string[]
}): Promise<{ createdProposals: PelagoGovernanceProposalRecord[]; deduplicatedCount: number }> {
  const { runtime, now, mode, authorBot, candidates, secrets } = input
  const deptById = new Map<string, PelagoDepartmentRecord>(
    input.departments.map((d) => [d.deptId, d])
  )
  const existingSharedLines = parseBotMemoryFacts(input.sharedMemoryText).map((f) => f.text)
  const recentRejectedCutoff = now - REJECTED_COOLDOWN_MS
  const blockedSharedTexts: string[] = [...existingSharedLines]
  const blockedDeptTexts = new Map<string, string[]>()
  for (const [deptId, text] of input.deptMemoryPreviews.entries()) {
    blockedDeptTexts.set(
      deptId,
      text
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => Boolean(l) && !/^#{1,6}\s/.test(l))
    )
  }
  const collectProposalLines = (p: PelagoGovernanceProposalRecord) => {
    const txt = extractProposalMemoryText(p)
    if (!txt) {
      return
    }
    if (p.action === 'shared_memory.edit') {
      blockedSharedTexts.push(txt)
    } else if (p.action === 'department.memory.set') {
      const list = blockedDeptTexts.get(p.targetId) ?? []
      list.push(txt)
      blockedDeptTexts.set(p.targetId, list)
    }
  }
  for (const p of input.pendingProposals) {
    collectProposalLines(p)
  }
  for (const p of input.rejectedProposals) {
    if ((p.decidedAt ?? p.createdAt) >= recentRejectedCutoff) {
      collectProposalLines(p)
    }
  }

  const createdProposals: PelagoGovernanceProposalRecord[] = []
  let deduplicatedCount = 0
  const actorBotId = authorBot?.id ?? '__pelago_memory__'
  const actorBotName = authorBot?.name ?? 'Pelago Memory'

  for (const cand of candidates) {
    if (createdProposals.length >= MAX_SUGGESTIONS_PER_RUN) {
      break
    }
    if (
      containsCombatMemorySecret(cand.text, secrets) ||
      containsCombatMemorySecret(cand.reason, secrets) ||
      (cand.evidenceSource ? containsCombatMemorySecret(cand.evidenceSource, secrets) : false)
    ) {
      continue
    }
    const sanitizedText = scrubDirectToolText(sanitizeUntrustedSubrunText(cand.text), secrets)
      .replace(COMBAT_MEMORY_BIDI_RE, '')
      .replace(/\s+/g, ' ')
      .trim()
    if (!sanitizedText || sanitizedText.length < 8) {
      continue
    }
    const sanitizedReason = scrubDirectToolText(sanitizeUntrustedSubrunText(cand.reason), secrets)
      .replace(COMBAT_MEMORY_BIDI_RE, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 260)
    const evidenceSource = cand.evidenceSource
      ? scrubDirectToolText(sanitizeUntrustedSubrunText(cand.evidenceSource), secrets)
          .replace(COMBAT_MEMORY_BIDI_RE, '')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 80)
      : 'Combat Memory'

    if (cand.scope === 'department') {
      if (!cand.deptId || !deptById.has(cand.deptId)) {
        continue
      }
      const dept = deptById.get(cand.deptId)!
      const existingDept = blockedDeptTexts.get(dept.deptId) ?? []
      if (isDuplicateMemoryFact(sanitizedText, existingDept)) {
        deduplicatedCount += 1
        continue
      }
      existingDept.push(sanitizedText)
      blockedDeptTexts.set(dept.deptId, existingDept)
      const proposal = await runtime.pelagoOrg.createProposal(
        {
          actorBotId,
          actorBotName,
          action: 'department.memory.set',
          targetId: dept.deptId,
          summary: `Suggest department memory for ${dept.name}: ${sanitizedText.slice(0, 100)}`,
          reason: sanitizedReason || null,
          payloadJson: JSON.stringify({
            deptId: dept.deptId,
            name: dept.name,
            op: 'append',
            text: sanitizedText,
            sourceLabel: evidenceSource,
            source: 'combat_memory_consolidation'
          })
        },
        { silentImPush: mode !== 'manual' }
      )
      createdProposals.push(proposal)
      continue
    }

    if (isDuplicateMemoryFact(sanitizedText, blockedSharedTexts)) {
      deduplicatedCount += 1
      continue
    }
    blockedSharedTexts.push(sanitizedText)
    const proposal = await runtime.pelagoOrg.createProposal(
      {
        actorBotId,
        actorBotName,
        action: 'shared_memory.edit',
        targetId: '_shared/MEMORY.md',
        summary: `Suggest shared memory fact: ${sanitizedText.slice(0, 100)}`,
        reason: sanitizedReason || null,
        payloadJson: JSON.stringify({
          op: 'add',
          text: sanitizedText,
          sourceLabel: evidenceSource,
          source: 'combat_memory_consolidation'
        })
      },
      { silentImPush: mode !== 'manual' }
    )
    createdProposals.push(proposal)
  }

  return { createdProposals, deduplicatedCount }
}

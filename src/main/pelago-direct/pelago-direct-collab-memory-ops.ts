// Governed shared & department memory operations for Pelago Direct native collaboration tools.
import { scoreSharedMemoryLineMatch } from '../../shared/text/cjk-tokenizer'
import type { Bot } from '../../shared/bot-types'
import { foundSkillsText } from '../../shared/skills/company-skill-words'
import { normalizeBotOrg } from '../../shared/ztc-bots/pelago-org-tree'
import { ztcBotSharedMemoryEnabled } from '../../shared/ztc-bots/ztc-shared-bot-contract'
import {
  readPelagoDepartmentMemory,
  withPelagoDepartmentMemoryLock,
  writePelagoDepartmentMemory
} from '../bots/pelago-org/pelago-department-memory'
import { departmentMemorySnapshot } from '../bots/pelago-org/pelago-department-memory-snapshot'
import {
  evaluatePelagoGovernanceAccess,
  type PelagoGovernanceDecision,
  type PelagoGovernanceRequest
} from '../bots/pelago-org/pelago-governance-gate'
import { isLookAroundOrTidyUpSession, resolveGovernanceTurnContext } from '../bots/pelago-org/pelago-governance-turn-context'
import { collectAuthorizedDepartmentsForDeliverables } from '../bots/pelago-shared-deliverables'
import {
  addZtcSharedMemoryFact,
  readZtcSharedRawFiles,
  readZtcSharedSnapshot,
  serializedZtcSharedMemoryOp
} from '../bots/ztc-shared/ztc-shared-bot-store'
import { searchCompanySkills } from '../bots/ztc-shared/ztc-company-skills'
import { readZtcSharedDefaults } from '../bots/ztc-shared/ztc-shared-defaults-and-skills'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import {
  queueDepartmentProposal,
  recordDepartmentAudit
} from '../runtime/rpc/methods/pelago-department-aux-methods'
import {
  auditBotSharedMemoryAction, boundedBeforeSharedMemoryJson, createSharedMemoryProposal,
  linkSharedMemoryEvidence, validateSharedMemoryEvidence
} from '../runtime/rpc/methods/ztc-bots-shared-memory-audit'
import { collectAllPelagoCredentialVaultSecrets } from '../bots/pelago-vault/pelago-credential-vault-store'
import { assertNoSecretsInStagedWrite } from '../bots/pelago-org/pelago-subordinate-fs-safe'
import { collectActiveModelFabricVaultSecrets } from './pelago-direct-model-catalog'
import { scrubDirectToolText } from './pelago-direct-output-sanitizer'

const MAX_COMPANY_MEMORY_FACT_CHARS = 2_000
const MAX_DEPARTMENT_MEMORY_CHARS = 120_000

export function searchRawSharedMemory(
  raw: { memory: string | null; topics?: readonly { name: string; content: string | null }[] },
  query: string
): { file: string; line: number; text: string }[] {
  const trimmed = query.trim()
  if (!trimmed) { return [] }
  const scored: { file: string; line: number; text: string; score: number; order: number }[] = []
  let order = 0
  const scan = (file: string, content: string | null): void => {
    if (!content) { return }
    const lines = content.split(/\r?\n/)
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i]!
      const score = scoreSharedMemoryLineMatch(line, trimmed)
      if (score > 0) {
        scored.push({ file, line: i + 1, text: line.trim().slice(0, 280), score, order: order++ })
      }
    }
  }
  scan('MEMORY.md', raw.memory)
  for (const topic of raw.topics ?? []) { scan(`memory/${topic.name}`, topic.content) }
  scored.sort((a, b) => b.score - a.score || a.order - b.order)
  return scored.slice(0, 25).map(({ file, line, text }) => ({ file, line, text }))
}

async function authorizeInProcessBotGovernance(
  runtime: OrcaRuntimeService,
  callerBot: Bot,
  sessionId: string,
  request: PelagoGovernanceRequest
): Promise<Extract<Exclude<PelagoGovernanceDecision, { verdict: 'deny' }>, { actorKind: 'bot' }>> {
  if (isLookAroundOrTidyUpSession(runtime, sessionId)) { throw new Error('Look-around sessions are read-only and cannot change company settings.') }
  const [defaults, departments, rawDelegation] = await Promise.all([
    readZtcSharedDefaults().catch(() => null),
    runtime.pelagoOrg.listDepartments(),
    runtime.pelagoOrg.findActiveDelegationForSession(sessionId).catch(() => null)
  ])
  const activeDelegation =
    rawDelegation && rawDelegation.assigneeBotId === callerBot.id ? rawDelegation : null
  const decision = evaluatePelagoGovernanceAccess({
    isOwnerCaller: false,
    callerBot,
    turnActsForOwner: true,
    ...resolveGovernanceTurnContext(runtime, sessionId, activeDelegation),
    bots: runtime.bots.list(),
    departments,
    policy: defaults?.governancePolicy ?? 'approval',
    activeDelegation,
    request
  })
  if (decision.verdict === 'deny') { throw new Error(decision.message) }
  if (decision.actorKind !== 'bot') { throw new Error('Expected bot governance decision.') }
  return decision
}

export async function readCollabSharedMemory(
  runtime: OrcaRuntimeService,
  callerBot: Bot,
  input: { scope: 'company' | 'department'; departmentId?: string; query?: string }
): Promise<Record<string, unknown>> {
  if (input.scope === 'company') {
    const query = input.query?.trim()
    const skills = query ? await searchCompanySkills(query, callerBot) : null
    const isMemoryOn = ztcBotSharedMemoryEnabled(callerBot)
    if (!isMemoryOn && !skills) {
      throw new Error('Company shared memory access is disabled for this employee.')
    }
    const raw = isMemoryOn ? await readZtcSharedRawFiles() : { memory: '' }
    if (query) {
      const matches = searchRawSharedMemory(raw, query)
      const found = skills && foundSkillsText(skills, matches.length > 0)
      return { scope: 'company', query, matches, ...(found ? { skills: found } : {}) }
    }
    const mem = raw.memory ?? ''
    return { scope: 'company', memory: mem.slice(0, 12_000), truncated: mem.length > 12_000 }
  }
  const departments = await runtime.pelagoOrg.listDepartments()
  const targetDeptId =
    input.departmentId?.trim() ||
    normalizeBotOrg(callerBot).departmentId ||
    departments.find((d) => d.headBotId === callerBot.id)?.deptId ||
    ''
  if (!targetDeptId) {
    throw new Error('No department_id specified and you do not belong to a department.')
  }
  const dept = departments.find((d) => d.deptId === targetDeptId)
  if (!dept) {
    throw new Error(`Department not found: ${targetDeptId}`)
  }
  const authorized = collectAuthorizedDepartmentsForDeliverables(callerBot, departments)
  if (!authorized.some((d) => d.deptId === targetDeptId)) {
    throw new Error(`Not authorized to read department memory for ${targetDeptId}.`)
  }
  const text = await readPelagoDepartmentMemory(targetDeptId)
  if (input.query?.trim()) {
    const q = input.query.trim()
    return { scope: 'department', departmentId: dept.deptId, departmentName: dept.name, query: q, matches: searchRawSharedMemory({ memory: text }, q) }
  }
  return { scope: 'department', departmentId: dept.deptId, departmentName: dept.name, text: text.slice(0, 12_000), truncated: text.length > 12_000 }
}

export async function writeCollabSharedMemory(
  runtime: OrcaRuntimeService,
  callerBot: Bot,
  sessionId: string,
  input: {
    scope: 'company' | 'department'
    mode?: 'append' | 'replace'
    text: string
    departmentId?: string
    reason?: string
    artifactId?: string
  }
): Promise<Record<string, unknown>> {
  const [modelSecrets, credSecrets] = await Promise.all([
    collectActiveModelFabricVaultSecrets().catch(() => []),
    collectAllPelagoCredentialVaultSecrets().catch(() => [])
  ])
  const vaultSecrets = [...modelSecrets, ...credSecrets]
  const rawTrimmed = input.text.trim()
  if (!rawTrimmed) {
    throw new Error('Memory text must be non-empty.')
  }
  await assertNoSecretsInStagedWrite(
    rawTrimmed,
    input.scope === 'company' ? '_shared/MEMORY.md' : '_departments/MEMORY.md',
    vaultSecrets
  )
  const trimmed = rawTrimmed
  const safeReason = input.reason ? scrubDirectToolText(input.reason, vaultSecrets) : undefined
  if (input.scope === 'company') {
    if (input.mode === 'replace') {
      throw new Error(
        'mode="replace" is only supported for scope="department"; use mode="append" to add facts to company shared memory.'
      )
    }
    if (trimmed.length > MAX_COMPANY_MEMORY_FACT_CHARS) {
      throw new Error(
        `Company shared memory fact exceeds maximum length (${MAX_COMPANY_MEMORY_FACT_CHARS} chars).`
      )
    }
    runtime.bots.assertEnabled()
    const gate = await authorizeInProcessBotGovernance(runtime, callerBot, sessionId, {
      action: 'shared_memory.edit'
    })
    const evidence = input.artifactId?.trim() ? { artifactId: input.artifactId.trim() } : undefined
    if (evidence) {
      await validateSharedMemoryEvidence(runtime, gate, evidence)
    }
    if (gate.verdict === 'propose') {
      const proposal = await createSharedMemoryProposal(
        runtime,
        gate,
        'shared_memory.edit',
        `Add shared memory fact: ${trimmed.slice(0, 100)}`,
        safeReason,
        {
          op: 'add',
          text: trimmed,
          sourceLabel: gate.actorBot.name,
          ...(evidence ? { evidence } : {})
        }
      )
      return { scope: 'company', pendingApproval: true, proposalId: proposal.proposalId }
    }
    return serializedZtcSharedMemoryOp(async () => {
      const beforeSnap = await readZtcSharedSnapshot()
      const result = await addZtcSharedMemoryFact(runtime.bots.memory, {
        text: trimmed,
        sourceLabel: callerBot.name,
        by: { kind: 'bot', sessionId }
      })
      const linkedProvenance = evidence
        ? await linkSharedMemoryEvidence(runtime, result.line, trimmed, evidence)
        : undefined
      await auditBotSharedMemoryAction(
        runtime,
        gate,
        'shared_memory.edit',
        `Added shared memory fact: ${trimmed.slice(0, 100)}`,
        safeReason,
        boundedBeforeSharedMemoryJson(beforeSnap.memory),
        JSON.stringify({
          text: trimmed,
          ...result,
          ...(linkedProvenance ? { provenance: linkedProvenance } : {})
        })
      )
      runtime.notifyBotsChanged({ kinds: ['settings'] })
      return { scope: 'company', pendingApproval: false, ...result }
    })
  }

  const departments = await runtime.pelagoOrg.listDepartments()
  const targetDeptId =
    input.departmentId?.trim() ||
    normalizeBotOrg(callerBot).departmentId ||
    departments.find((d) => d.headBotId === callerBot.id)?.deptId ||
    ''
  if (!targetDeptId) {
    throw new Error('No department_id specified and you do not belong to a department.')
  }
  const dept = departments.find((d) => d.deptId === targetDeptId)
  if (!dept) {
    throw new Error(`Department not found: ${targetDeptId}`)
  }
  const gate = await authorizeInProcessBotGovernance(runtime, callerBot, sessionId, {
    action: 'department.memory.set',
    targetDepartmentId: targetDeptId
  })
  return withPelagoDepartmentMemoryLock(targetDeptId, async () => {
    const prev = await readPelagoDepartmentMemory(targetDeptId)
    const mode = input.mode ?? 'append'
    const nextText =
      mode === 'replace'
        ? trimmed
        : prev.trim()
          ? `${prev.trimEnd()}\n${trimmed.startsWith('- ') ? trimmed : `- ${trimmed}`}`
          : trimmed.startsWith('- ')
            ? trimmed
            : `- ${trimmed}`
    if (nextText.length > MAX_DEPARTMENT_MEMORY_CHARS) {
      throw new Error(
        `Department shared memory would exceed maximum size (${MAX_DEPARTMENT_MEMORY_CHARS} chars).`
      )
    }
    if (gate.verdict === 'propose') {
      const queued = await queueDepartmentProposal(
        runtime,
        gate,
        'department.memory.set',
        targetDeptId,
        `Update department MEMORY.md for "${dept.name}"`,
        safeReason,
        { deptId: targetDeptId, text: nextText }
      )
      return {
        scope: 'department',
        departmentId: targetDeptId,
        pendingApproval: true,
        proposalId: queued.proposal.proposalId
      }
    }
    const saved = await writePelagoDepartmentMemory(targetDeptId, nextText)
    await recordDepartmentAudit(
      runtime,
      gate,
      'department.memory.set',
      targetDeptId,
      `Updated department MEMORY.md for "${dept.name}"`,
      safeReason,
      departmentMemorySnapshot(targetDeptId, prev),
      departmentMemorySnapshot(targetDeptId, saved)
    )
    return {
      scope: 'department',
      departmentId: targetDeptId,
      pendingApproval: false,
      length: saved.length
    }
  })
}

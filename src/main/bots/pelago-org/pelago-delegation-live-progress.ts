// Honest live-progress derivation for delegations from real questions, approvals, notes, children, and session tools.
import { basename } from 'node:path'
import type { Bot } from '../../../shared/bot-types'
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import type {
  PelagoDelegationLiveProgress,
  PelagoDelegationQuestionRecord
} from '../../../shared/ztc-bots/pelago-delegation-question-contract'
import type { PelagoGovernanceProposalRecord } from '../../../shared/ztc-bots/pelago-governance-contract'
import { getStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { scrubDirectToolText } from '../../pelago-direct/pelago-direct-output-sanitizer'
import { collectActiveModelFabricVaultSecrets } from '../../pelago-direct/pelago-direct-model-catalog'

const FILE_WRITE_TOOLS = new Set([
  'write_file',
  'edit_file',
  'apply_patch',
  'Write',
  'Edit',
  'str_replace_editor',
  'create_document',
  'edit_document',
  'generate_presentation',
  'edit_presentation',
  'create_spreadsheet',
  'edit_spreadsheet'
])
const FILE_READ_TOOLS = new Set(['read_file', 'Read', 'list_files', 'grep', 'Grep', 'Glob'])
const SHELL_TOOLS = new Set(['run_shell', 'Bash'])
const WEB_TOOLS = new Set(['web_search', 'web_fetch', 'browser_open', 'browser_snapshot'])

function extractPathBasename(input: unknown): string | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return null
  }
  const obj = input as Record<string, unknown>
  for (const key of ['path', 'file_path', 'filePath', 'target_file', 'filename']) {
    const val = obj[key]
    if (typeof val === 'string' && val.trim()) {
      const base = basename(val.trim().replaceAll('\\', '/'))
      if (base && base !== '.' && base !== '..') {
        return base.slice(0, 64)
      }
    }
  }
  return null
}

function summarizeToolActivity(name: string, input: unknown): string {
  const file = extractPathBasename(input)
  if (FILE_WRITE_TOOLS.has(name)) {
    return file ? `Writing ${file}` : 'Editing files'
  }
  if (FILE_READ_TOOLS.has(name)) {
    return file ? `Reading ${file}` : 'Inspecting files'
  }
  if (SHELL_TOOLS.has(name)) {
    return 'Running commands or checks'
  }
  if (WEB_TOOLS.has(name)) {
    return 'Checking web sources'
  }
  if (name === 'delegation_dispatch') {
    return 'Assigning subtasks'
  }
  return 'Working on task'
}

export async function readRecentSessionToolActivity(
  sessionId: string | null | undefined
): Promise<{ note: string; updatedAt: number } | null> {
  if (!sessionId?.trim()) {
    return null
  }
  const host = getStructuredAgentSessionHost()
  if (!host || !host.hasSession(sessionId)) {
    return null
  }
  try {
    const { journal } = await host.conversation(sessionId)
    type ToolSnap = { name: string; input: unknown; at: number }
    const best: { running: ToolSnap | null; any: ToolSnap | null } = { running: null, any: null }
    await journal.reads.visitItems(
      { kinds: ['tool-call'], outputs: 'preview' },
      (_itemId, _sequence, body, _attribution, item) => {
        if (body.kind !== 'tool-call') {
          return
        }
        const snap: ToolSnap = {
          name: body.name,
          input: body.input,
          at: item.observedAt
        }
        if (body.state === 'running') {
          best.running = snap
        }
        best.any = snap
      }
    )
    const chosen = best.running ?? best.any
    if (!chosen) {
      return null
    }
    return {
      note: summarizeToolActivity(chosen.name, chosen.input),
      updatedAt: chosen.at
    }
  } catch {
    return null
  }
}

function botLabel(botId: string | null, botNameById: ReadonlyMap<string, string>): string | null {
  if (!botId) {
    return null
  }
  return botNameById.get(botId) ?? botId
}

export function computeDelegationLiveProgress(args: {
  delegation: PelagoDelegationRecord
  botNameById: ReadonlyMap<string, string>
  openUpwardQuestion?: PelagoDelegationQuestionRecord | null
  pendingProposal?: PelagoGovernanceProposalRecord | null
  openChildren?: readonly PelagoDelegationRecord[]
  toolActivity?: { note: string; updatedAt: number } | null
  scrub?: (s: string) => string
  now: number
}): PelagoDelegationLiveProgress {
  const {
    delegation,
    botNameById,
    openUpwardQuestion,
    pendingProposal,
    openChildren = [],
    toolActivity,
    now
  } = args
  const scrub = args.scrub ?? ((s: string) => s)
  const elapsedMs = Math.max(0, now - delegation.createdAt)

  if (openUpwardQuestion && openUpwardQuestion.status === 'open') {
    const targetName = botLabel(openUpwardQuestion.currentTargetBotId, botNameById)
    const waitingOnKind = openUpwardQuestion.currentTargetBotId ? 'answer' : 'owner_answer'
    const shortQ = scrub(openUpwardQuestion.questionText).replace(/\s+/g, ' ').trim().slice(0, 100)
    const note = targetName
      ? `Waiting for ${targetName} to answer: ${shortQ}`
      : `Waiting for your answer: ${shortQ}`
    return {
      note,
      updatedAt: openUpwardQuestion.updatedAt,
      source: 'waiting_answer',
      waitingOnKind,
      waitingOnBotId: openUpwardQuestion.currentTargetBotId,
      waitingOnName: targetName,
      waitingSinceAt: openUpwardQuestion.createdAt,
      openQuestionId: openUpwardQuestion.questionId,
      openQuestionText: shortQ,
      elapsedMs
    }
  }

  if (pendingProposal && pendingProposal.status === 'pending') {
    const approverName = botLabel(pendingProposal.approverBotId ?? null, botNameById)
    return {
      note: approverName ? `Waiting for ${approverName} to approve` : 'Waiting for your approval',
      updatedAt: pendingProposal.createdAt,
      source: 'waiting_approval',
      waitingOnKind: 'approval',
      waitingOnBotId: pendingProposal.approverBotId ?? null,
      waitingOnName: approverName,
      waitingSinceAt: pendingProposal.createdAt,
      elapsedMs
    }
  }

  const activeChildren = openChildren.filter(
    (c) => c.status === 'assigned' || c.status === 'in_progress' || c.status === 'rejected'
  )
  const childWaitNames = activeChildren
    .map((c) => botLabel(c.assigneeBotId, botNameById) ?? c.assigneeBotId)
    .filter((v, idx, arr) => arr.indexOf(v) === idx)
    .slice(0, 3)

  if (delegation.progressNote?.trim()) {
    return {
      note: scrub(delegation.progressNote.trim()).slice(0, 200),
      updatedAt: delegation.progressUpdatedAt ?? delegation.lastActivityAt,
      source: 'explicit',
      ...(childWaitNames.length > 0
        ? {
            waitingOnKind: 'subordinate' as const,
            waitingOnBotId: activeChildren[0]!.assigneeBotId,
            waitingOnName: childWaitNames.join(', '),
            waitingSinceAt: activeChildren[0]!.createdAt
          }
        : {}),
      elapsedMs
    }
  }

  if (activeChildren.length > 0) {
    const names = childWaitNames.join(', ')
    return {
      note: `Waiting on ${names}`,
      updatedAt: activeChildren[0]!.lastActivityAt,
      source: 'waiting_subordinate',
      waitingOnKind: 'subordinate',
      waitingOnBotId: activeChildren[0]!.assigneeBotId,
      waitingOnName: names,
      waitingSinceAt: activeChildren[0]!.createdAt,
      elapsedMs
    }
  }

  if (toolActivity) {
    return {
      note: scrub(toolActivity.note),
      updatedAt: toolActivity.updatedAt,
      source: 'tool_activity',
      elapsedMs
    }
  }

  const fallbackNote =
    delegation.status === 'submitted'
      ? 'Reported, waiting for review'
      : delegation.status === 'accepted'
        ? 'Completed and accepted'
        : delegation.status === 'canceled'
          ? 'Canceled'
          : delegation.status === 'failed'
            ? 'Stopped with an error'
            : delegation.status === 'escalated'
              ? 'Asked manager for help'
              : delegation.status === 'stalled'
                ? 'No recent progress'
                : 'Working on task'
  return {
    note: fallbackNote,
    updatedAt: delegation.lastActivityAt,
    source: 'status',
    elapsedMs
  }
}

export async function enrichDelegationsWithLiveProgress(
  runtime: OrcaRuntimeService,
  delegations: readonly PelagoDelegationRecord[],
  now = Date.now()
): Promise<PelagoDelegationRecord[]> {
  if (delegations.length === 0) {
    return []
  }
  const bots: readonly Bot[] = runtime.bots?.list?.() ?? []
  const botNameById = new Map(bots.map((b) => [b.id, b.name]))
  const [openQuestions, pendingProposals, vaultSecrets] = await Promise.all([
    runtime.pelagoOrg.listDelegationQuestions?.({ openOnly: true, direction: 'upward', limit: 200 }).catch(() => []) ?? Promise.resolve([]),
    runtime.pelagoOrg.listProposals?.('pending', 100).catch(() => []) ?? Promise.resolve([]),
    collectActiveModelFabricVaultSecrets().catch(() => [])
  ])
  const scrub = (s: string) => scrubDirectToolText(s, vaultSecrets)
  const questionByDel = new Map<string, PelagoDelegationQuestionRecord>()
  for (const q of openQuestions) {
    if (q.delegationId && !questionByDel.has(q.delegationId)) {
      questionByDel.set(q.delegationId, q)
    }
  }
  const proposalByDel = new Map<string, PelagoGovernanceProposalRecord>()
  for (const p of pendingProposals) {
    if (p.delegationId && !proposalByDel.has(p.delegationId)) {
      proposalByDel.set(p.delegationId, p)
    }
  }
  const childrenByParent = new Map<string, PelagoDelegationRecord[]>()
  for (const d of delegations) {
    if (d.parentDelegationId) {
      const list = childrenByParent.get(d.parentDelegationId) ?? []
      list.push(d)
      childrenByParent.set(d.parentDelegationId, list)
    }
  }

  return Promise.all(
    delegations.map(async (delegation) => {
      const openQ = questionByDel.get(delegation.delegationId) ?? null
      const pendingP = proposalByDel.get(delegation.delegationId) ?? null
      const children = childrenByParent.get(delegation.delegationId) ?? []
      const needsToolRead =
        !openQ &&
        !pendingP &&
        !delegation.progressNote &&
        (delegation.status === 'assigned' ||
          delegation.status === 'in_progress' ||
          delegation.status === 'rejected')
      const toolActivity = needsToolRead
        ? await readRecentSessionToolActivity(delegation.assigneeSessionId)
        : null
      const liveProgress = computeDelegationLiveProgress({
        delegation,
        botNameById,
        openUpwardQuestion: openQ,
        pendingProposal: pendingP,
        openChildren: children,
        toolActivity,
        scrub,
        now
      })
      return { ...delegation, liveProgress }
    })
  )
}

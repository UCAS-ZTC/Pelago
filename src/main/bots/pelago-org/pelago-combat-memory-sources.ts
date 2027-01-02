// Owner-verified combat signal collector for Company & Department memory consolidation.
// Ingests ONLY verified Desktop/IM owner messages, accepted delegations, completed owner pipelines, and owner-rooted war rooms.
import type { Bot } from '../../../shared/bot-types'
import { isNativeLocalLocation } from '../../../shared/execution-host/execution-host'
import { botOfHomeWorkspace } from '../../../shared/bots/bot-homes'
import { isVerifiedOwnerImConnectorBody } from '../../../shared/bots/bot-memory-source'
import type { BotGroupMessage } from '../../../shared/bots/bot-group-schema'
import { nativeChatProseToMarkdown } from '../../../shared/native-chat/transcript/row-content/native-chat-prose'
import type { PelagoDepartmentRecord } from '../../../shared/ztc-bots/pelago-department-schema'
import { collectActiveModelFabricVaultSecrets } from '../../pelago-direct/pelago-direct-model-catalog'
import { scrubDirectToolText } from '../../pelago-direct/pelago-direct-output-sanitizer'
import { redactSecretLike } from '../../../shared/crash-reporting/crash-report-redaction'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { readAgentSessionRecordStore } from '../../runtime/orchestration/addressing/session-lineage/structured-session-lineage'
import { botChatReads } from '../bot-chat-reads'
import { botGroupRoomOfSession, runtimeBotGroups } from '../bot-group-runtime'
import { isUntrustedEventPipelineRun } from '../pelago-pipelines/pelago-pipeline-signals'
import { whySentBack } from './pelago-task-corrections'

const MAX_SNIPPET_CHARS = 360
const MAX_TOTAL_SOURCE_CHARS = 18_000
const MAX_ITEMS_PER_CATEGORY = 12

export type CombatMemorySourceSnippet = {
  sourceKind: 'im_owner' | 'desktop_owner' | 'delegation' | 'pipeline' | 'war_room'
  label: string
  deptId?: string | null
  deptName?: string | null
  botName?: string | null
  text: string
  timestampMs: number
}

export type CollectedCombatMemoryCorpus = {
  snippets: CombatMemorySourceSnippet[]
  departments: PelagoDepartmentRecord[]
  secrets: string[]
  counts: {
    imOwner: number
    desktopOwner: number
    delegations: number
    pipelines: number
    warRooms: number
  }
}

function cleanSnippet(raw: string, secrets: readonly string[], maxLen = MAX_SNIPPET_CHARS): string {
  const scrubbed = redactSecretLike(scrubDirectToolText(raw, secrets))
  return scrubbed.replace(/\s+/g, ' ').trim().slice(0, maxLen)
}

function isTrustedOwnerWarRoomPost(msg: BotGroupMessage): boolean {
  return (
    msg.author.kind === 'owner' &&
    !msg.memorySource &&
    !msg.fromItems &&
    !msg.fromReports &&
    !msg.automationRun &&
    !msg.triggeredBy
  )
}

export async function collectCombatMemoryVaultSecrets(
  runtime: OrcaRuntimeService
): Promise<string[]> {
  const [fabricSecrets, imSecrets, webhookSnap] = await Promise.all([
    collectActiveModelFabricVaultSecrets().catch(() => []),
    runtime.imBridge?.configStore?.vault?.listAllSecrets?.().catch(() => []) ?? Promise.resolve([]),
    runtime.ztcEvents?.webhook?.status?.(true).catch(() => null) ?? Promise.resolve(null)
  ])
  const webhookToken =
    typeof webhookSnap?.token === 'string' && webhookSnap.token.trim().length >= 12
      ? [webhookSnap.token.trim()]
      : []
  return [...new Set([...fabricSecrets, ...imSecrets, ...webhookToken])]
}

/** Collects strictly owner-provenance-verified operational signals since `sinceMs`. */
export async function collectCombatMemoryCorpus(
  runtime: OrcaRuntimeService,
  sinceMs: number
): Promise<CollectedCombatMemoryCorpus> {
  const secrets = await collectCombatMemoryVaultSecrets(runtime)
  const bots: readonly Bot[] = runtime.bots.enabled() ? runtime.bots.list() : []
  const botById = new Map(bots.map((b) => [b.id, b]))
  const departments = await runtime.pelagoOrg.listDepartments().catch(() => [])
  const deptById = new Map<string, PelagoDepartmentRecord>()
  for (const d of departments) {
    deptById.set(d.deptId, d)
  }
  const deptByGroupId = new Map<string, PelagoDepartmentRecord>()
  for (const d of departments) {
    if (d.linkedGroupId) {
      deptByGroupId.set(d.linkedGroupId, d)
    }
  }

  const snippets: CombatMemorySourceSnippet[] = []
  const counts = { imOwner: 0, desktopOwner: 0, delegations: 0, pipelines: 0, warRooms: 0 }

  // 1. Verified Feishu/Telegram owner P2P DMs & desktop direct owner messages across active bots
  const reads = botChatReads(runtime)
  const records = readAgentSessionRecordStore()?.listRecords() ?? []
  const botChatSessionIds = new Map<string, Bot>()
  for (const bot of bots) {
    if (!bot.paused && bot.chatSessionId) {
      botChatSessionIds.set(bot.chatSessionId, bot)
    }
  }
  const spokenAt = (rec: (typeof records)[number]): number =>
    rec.lastTurn?.at ?? rec.updatedAt ?? rec.createdAt ?? 0
  const relevantRecords = records
    .filter((rec) => {
      if (!isNativeLocalLocation(rec.location)) {
        return false
      }
      if (botGroupRoomOfSession(runtime, rec.sessionId)) {
        return false
      }
      const updated = spokenAt(rec)
      if (updated < sinceMs) {
        return false
      }
      if (botChatSessionIds.has(rec.sessionId)) {
        return true
      }
      const home = botOfHomeWorkspace(bots, rec.location.workspaceId)
      if (home) {
        return !home.paused
      }
      const persona = rec.personaBotId ? botById.get(rec.personaBotId) : undefined
      return Boolean(persona && !persona.paused)
    })
    .toSorted((a, b) => spokenAt(b) - spokenAt(a))
    .slice(0, 16)

  for (const rec of relevantRecords) {
    if (counts.imOwner + counts.desktopOwner >= MAX_ITEMS_PER_CATEGORY * 2) {
      break
    }
    const bot =
      botChatSessionIds.get(rec.sessionId) ??
      (rec.personaBotId ? botById.get(rec.personaBotId) : undefined)
    const dept = bot?.org?.departmentId ? deptById.get(bot.org.departmentId) : undefined
    const items = await reads.messagesSince(rec.sessionId, sinceMs).catch(() => [])
    for (const item of items) {
      if (item.observedAt < sinceMs || item.body.kind !== 'message' || item.body.role !== 'user') {
        continue
      }
      const isImOwner = isVerifiedOwnerImConnectorBody(item.body)
      const isDesktopOwner = !item.body.from && !item.body.origin && !item.body.memorySource
      if (!isImOwner && !isDesktopOwner) {
        continue
      }
      if (isImOwner && counts.imOwner >= MAX_ITEMS_PER_CATEGORY) {
        continue
      }
      if (!isImOwner && counts.desktopOwner >= MAX_ITEMS_PER_CATEGORY) {
        continue
      }
      const rawText = nativeChatProseToMarkdown(item.body.blocks).trim()
      // Skip wrapped group-chat prompt harnesses to avoid noisy duplication with step 4.
      if (!rawText || rawText.length < 12 || rawText.startsWith('You are responding in the shared group')) {
        continue
      }
      const text = cleanSnippet(rawText, secrets)
      if (!text) {
        continue
      }
      if (isImOwner) {
        counts.imOwner += 1
        const channelName = item.body.asker?.source === 'telegram' ? 'Telegram' : 'Feishu'
        snippets.push({
          sourceKind: 'im_owner',
          label: `${channelName} Owner DM`,
          deptId: dept?.deptId ?? null,
          deptName: dept?.name ?? null,
          botName: bot?.name ?? null,
          text,
          timestampMs: item.observedAt
        })
      } else {
        counts.desktopOwner += 1
        snippets.push({
          sourceKind: 'desktop_owner',
          label: 'Desktop Owner Chat',
          deptId: dept?.deptId ?? null,
          deptName: dept?.name ?? null,
          botName: bot?.name ?? null,
          text,
          timestampMs: item.observedAt
        })
      }
    }
  }

  // 2. Accepted delegations (`status === 'accepted'`) that were sent back before: what was wrong is what can be learned.
  // What was merely delivered stands with its task; put here, "60 people in 6 groups" was offered as company memory.
  const delegations = await runtime.pelagoOrg.listDelegations({ limit: 40 }).catch(() => [])
  for (const d of delegations) {
    if (counts.delegations >= MAX_ITEMS_PER_CATEGORY) {
      break
    }
    const ts = d.settledAt ?? d.updatedAt
    if (d.status !== 'accepted' || ts < sinceMs || !whySentBack(d)) {
      continue
    }
    const assignee = botById.get(d.assigneeBotId)
    const dept = assignee?.org?.departmentId ? deptById.get(assignee.org.departmentId) : undefined
    const body = cleanSnippet(`Task: ${d.title} | Sent back because: ${whySentBack(d)}`, secrets)
    if (!body) {
      continue
    }
    counts.delegations += 1
    snippets.push({
      sourceKind: 'delegation',
      label: `Accepted task: ${cleanSnippet(d.title, secrets).slice(0, 60)}`,
      deptId: dept?.deptId ?? null,
      deptName: dept?.name ?? null,
      botName: assignee?.name ?? null,
      text: body,
      timestampMs: ts
    })
  }

  // 3. Completed owner-authorized SOP pipeline runs (strictly excluding untrusted-event runs!)
  const runs = await runtime.pelagoPipelines?.listRuns?.({ limit: 30 }).catch(() => []) ?? []
  for (const run of runs) {
    if (counts.pipelines >= MAX_ITEMS_PER_CATEGORY) {
      break
    }
    const ts = run.settledAt ?? run.updatedAt ?? run.startedAt ?? run.createdAt
    if (
      run.status !== 'completed' ||
      ts < sinceMs ||
      !run.actsForOwner ||
      isUntrustedEventPipelineRun(run)
    ) {
      continue
    }
    const rawOutput = run.output ?? run.cursor.lastAgentOutput
    const summaryText =
      rawOutput && Object.keys(rawOutput).length > 0
        ? `${run.pipelineName}: ${JSON.stringify(rawOutput)}`
        : ''
    const cleaned = cleanSnippet(summaryText, secrets)
    if (!cleaned || cleaned.length < 20) {
      continue
    }
    counts.pipelines += 1
    snippets.push({
      sourceKind: 'pipeline',
      label: `SOP Pipeline "${run.pipelineName}"`,
      text: cleaned,
      timestampMs: ts
    })
  }

  // 4. Owner-rooted War Room / Department Group threads & settled synthesis conclusions
  if (runtime.bots.enabled()) {
    const groupStore = runtimeBotGroups(runtime).store
    const groups = groupStore.list()
    for (const group of groups) {
      if (counts.warRooms >= MAX_ITEMS_PER_CATEGORY) {
        break
      }
      const dept = deptByGroupId.get(group.id)
      const msgs = groupStore.messages(group.id, 30)
      const trustedRootIds = new Set<string>()
      for (const m of msgs) {
        if (isTrustedOwnerWarRoomPost(m)) {
          trustedRootIds.add(m.id)
        }
      }
      for (const m of msgs) {
        if (counts.warRooms >= MAX_ITEMS_PER_CATEGORY) {
          break
        }
        if (m.createdAt < sinceMs) {
          continue
        }
        const isTrustedRoot = trustedRootIds.has(m.id)
        const isTrustedSynthesis =
          m.synthesis === true && Boolean(m.rootRequestId && trustedRootIds.has(m.rootRequestId))
        if (!isTrustedRoot && !isTrustedSynthesis) {
          continue
        }
        const replyTexts = m.turns
          .map((t) => (t.reply ?? t.answer ?? '').trim())
          .filter(Boolean)
          .slice(0, 2)
        const combined = isTrustedRoot
          ? `Owner in #${group.name}: ${m.text}${replyTexts.length > 0 ? ` | Conclusion: ${replyTexts.join(' ; ')}` : ''}`
          : `War-Room Synthesis in #${group.name}: ${replyTexts.join(' ; ') || m.text}`
        const cleaned = cleanSnippet(combined, secrets)
        if (!cleaned || cleaned.length < 16) {
          continue
        }
        counts.warRooms += 1
        snippets.push({
          sourceKind: 'war_room',
          label: dept ? `War Room #${group.name} (${dept.name})` : `Group #${group.name}`,
          deptId: dept?.deptId ?? null,
          deptName: dept?.name ?? null,
          text: cleaned,
          timestampMs: m.createdAt
        })
      }
    }
  }

  // Sort newest first & enforce total prompt budget
  snippets.sort((a, b) => b.timestampMs - a.timestampMs)
  const bounded: CombatMemorySourceSnippet[] = []
  let usedChars = 0
  for (const s of snippets) {
    if (usedChars + s.text.length > MAX_TOTAL_SOURCE_CHARS) {
      break
    }
    usedChars += s.text.length
    bounded.push(s)
  }

  return { snippets: bounded, departments, secrets, counts }
}

// Organization, conversation, SOP, approval, and task reference providers (5 kinds) + 12-kind registrar.
import type { PelagoReferenceCandidate } from '../../shared/references/pelago-reference-contracts'
import { formatPelagoReferenceUri } from '../../shared/references/pelago-reference-uri'
import {
  canAccessApprovalRef,
  canAccessBotRef,
  canAccessChatRef,
  canAccessSopRef,
  canAccessTaskRef,
  deniedReferenceResult
} from './pelago-reference-access'
import {
  clipReferenceText,
  rankPelagoReferenceCandidates,
  scorePelagoReferenceMatch,
  type PelagoReferenceProvider,
  type PelagoReferenceRegistry
} from './pelago-reference-registry'
import type { PelagoReferenceDataSources } from './pelago-reference-providers-types'
import { createKnowledgeReferenceProviders } from './pelago-reference-providers-knowledge'
import { createWorkspaceReferenceProviders } from './pelago-reference-providers-workspace'

export function createOrgReferenceProviders(
  sources: PelagoReferenceDataSources
): PelagoReferenceProvider[] {
  const botProvider: PelagoReferenceProvider = {
    kind: 'bot',
    async search({ query, limit }, ctx) {
      const rows = (sources.listBots ? await sources.listBots() : []).filter((b) =>
        canAccessBotRef(b, ctx)
      )
      const candidates: PelagoReferenceCandidate[] = rows.map((bot) => ({
        uri: formatPelagoReferenceUri('bot', bot.id),
        kind: 'bot',
        id: bot.id,
        title: bot.name,
        subtitle: [bot.role, bot.department, bot.paused ? 'paused' : null].filter(Boolean).join(' | '),
        score: query
          ? scorePelagoReferenceMatch(query, bot.name, bot.role, bot.department, bot.description)
          : 1
      }))
      return query ? rankPelagoReferenceCandidates(candidates, limit) : candidates.slice(0, limit)
    },
    async resolve(ref, { full }, ctx) {
      const rows = sources.listBots ? await sources.listBots() : []
      const found = rows.find((b) => b.id === ref.id)
      if (!found) {
        return null
      }
      if (!canAccessBotRef(found, ctx)) {
        return deniedReferenceResult(ref.id, 'bot')
      }
      const subtitle = [found.role, found.department, found.modelTier, found.paused ? 'paused' : 'active']
        .filter(Boolean)
        .join(' | ')
      return {
        exists: true,
        title: found.name,
        subtitle,
        summary: found.description || `Pelago employee ${found.name} (${subtitle || 'active'}).`,
        ...(full
          ? {
              body: `Employee: ${found.name} (${found.id})\nRole: ${found.role ?? 'member'}\nDepartment: ${found.department ?? 'unassigned'}\nTier: ${found.modelTier ?? 'default'}\nStatus: ${found.paused ? 'paused' : 'active'}\n\n${found.description ?? ''}`
            }
          : {})
      }
    }
  }

  const chatProvider: PelagoReferenceProvider = {
    kind: 'chat',
    async search({ query, limit }, ctx) {
      const rows = (sources.listChats ? await sources.listChats() : []).filter((c) =>
        canAccessChatRef(c, ctx)
      )
      const candidates: PelagoReferenceCandidate[] = rows.map((chat) => ({
        uri: formatPelagoReferenceUri('chat', chat.id),
        kind: 'chat',
        id: chat.id,
        title: chat.title,
        subtitle: chat.botName ? `with ${chat.botName}` : undefined,
        score: query ? scorePelagoReferenceMatch(query, chat.title, chat.botName, chat.summary) : 1,
        meta: {
          ...(chat.chatType ? { chatType: chat.chatType } : {}),
          ...(chat.botName ? { botName: chat.botName } : {})
        }
      }))
      return query ? rankPelagoReferenceCandidates(candidates, limit) : candidates.slice(0, limit)
    },
    async resolve(ref, { full }, ctx) {
      const rows = sources.listChats ? await sources.listChats() : []
      const found = rows.find((c) => c.id === ref.id)
      if (!found) {
        return null
      }
      if (!canAccessChatRef(found, ctx)) {
        return deniedReferenceResult(ref.id, 'chat')
      }
      const transcript = full && found.readTranscript ? await found.readTranscript() : null
      return {
        exists: true,
        title: found.title,
        subtitle: found.botName ? `Employee: ${found.botName}` : undefined,
        summary: found.summary || `Conversation "${found.title}" (${found.id}).`,
        updatedAt: found.updatedAt,
        ...(full ? { body: transcript ?? found.summary ?? '' } : {})
      }
    }
  }

  const sopProvider: PelagoReferenceProvider = {
    kind: 'sop',
    async search({ query, limit }, ctx) {
      const rows = (sources.listSops ? await sources.listSops() : []).filter((s) =>
        canAccessSopRef(s, ctx)
      )
      const candidates: PelagoReferenceCandidate[] = rows.map((sop) => ({
        uri: formatPelagoReferenceUri('sop', sop.id),
        kind: 'sop',
        id: sop.id,
        title: sop.name,
        subtitle: [
          sop.stageCount !== undefined ? `${sop.stageCount} stages` : null,
          sop.lastStatus ?? null
        ]
          .filter(Boolean)
          .join(' | '),
        score: query ? scorePelagoReferenceMatch(query, sop.name, sop.description, sop.id) : 1
      }))
      return query ? rankPelagoReferenceCandidates(candidates, limit) : candidates.slice(0, limit)
    },
    async resolve(ref, { full }, ctx) {
      const rows = sources.listSops ? await sources.listSops() : []
      const found = rows.find((s) => s.id === ref.id)
      if (!found) {
        return null
      }
      if (!canAccessSopRef(found, ctx)) {
        return deniedReferenceResult(ref.id, 'sop')
      }
      return {
        exists: true,
        title: found.name,
        subtitle: [
          found.stageCount !== undefined ? `${found.stageCount} stages` : null,
          found.schedule ?? null,
          found.lastStatus ?? null
        ]
          .filter(Boolean)
          .join(' | '),
        summary: found.description || `SOP Pipeline "${found.name}".`,
        updatedAt: found.updatedAt,
        ...(full ? { body: found.body ?? found.description ?? '' } : {})
      }
    }
  }

  const approvalProvider: PelagoReferenceProvider = {
    kind: 'approval',
    async search({ query, limit }, ctx) {
      const rows = (sources.listApprovals ? await sources.listApprovals() : []).filter((p) =>
        canAccessApprovalRef(p, ctx)
      )
      const candidates: PelagoReferenceCandidate[] = rows.map((p) => ({
        uri: formatPelagoReferenceUri('approval', p.id),
        kind: 'approval',
        id: p.id,
        title: p.summary,
        subtitle: [p.status, p.action, p.actorBotName].filter(Boolean).join(' | '),
        score: query
          ? scorePelagoReferenceMatch(query, p.summary, p.action, p.actorBotName, p.id)
          : 1
      }))
      return query ? rankPelagoReferenceCandidates(candidates, limit) : candidates.slice(0, limit)
    },
    async resolve(ref, { full }, ctx) {
      const rows = sources.listApprovals ? await sources.listApprovals() : []
      const found = rows.find((p) => p.id === ref.id)
      if (!found) {
        return null
      }
      if (!canAccessApprovalRef(found, ctx)) {
        return deniedReferenceResult(ref.id, 'approval')
      }
      return {
        exists: true,
        title: found.summary,
        subtitle: [
          found.status,
          found.action,
          found.actorBotName,
          found.screenAskId ? `ask:${found.screenAskId}` : null
        ]
          .filter(Boolean)
          .join(' | '),
        summary: found.reason || `${found.action} by ${found.actorBotName} (${found.status}).`,
        updatedAt: found.createdAt,
        ...(full
          ? {
              body: [
                `Approval ${found.id}: ${found.summary}`,
                `Action: ${found.action}`,
                `Actor: ${found.actorBotName}`,
                `Target: ${found.targetId}`,
                `Status: ${found.status}`,
                found.screenAskId ? `ScreenAskID: ${found.screenAskId}` : null,
                found.reason ? `Reason: ${found.reason}` : null,
                found.payloadJson ? `\nPayload:\n${found.payloadJson}` : null
              ]
                .filter(Boolean)
                .join('\n')
            }
          : {})
      }
    }
  }

  const taskProvider: PelagoReferenceProvider = {
    kind: 'task',
    async search({ query, limit }, ctx) {
      const rows = (sources.listTasks ? await sources.listTasks() : []).filter((t) =>
        canAccessTaskRef(t, ctx)
      )
      const candidates: PelagoReferenceCandidate[] = rows.map((t) => ({
        uri: formatPelagoReferenceUri('task', t.id),
        kind: 'task',
        id: t.id,
        title: t.title,
        subtitle: [t.status, t.assigneeName ?? t.assigneeBotId].filter(Boolean).join(' | '),
        score: query
          ? scorePelagoReferenceMatch(query, t.title, t.id, t.assigneeName, t.summary)
          : 1
      }))
      return query ? rankPelagoReferenceCandidates(candidates, limit) : candidates.slice(0, limit)
    },
    async resolve(ref, { full }, ctx) {
      const rows = sources.listTasks ? await sources.listTasks() : []
      const found = rows.find((t) => t.id === ref.id)
      if (!found) {
        return null
      }
      if (!canAccessTaskRef(found, ctx)) {
        return deniedReferenceResult(ref.id, 'task')
      }
      return {
        exists: true,
        title: found.title,
        subtitle: [found.status, found.assigneeName ?? found.assigneeBotId].filter(Boolean).join(' | '),
        summary: found.summary || clipReferenceText(found.body || found.title, 320),
        updatedAt: found.updatedAt,
        ...(full
          ? {
              body: [
                `Task ${found.id}: ${found.title}`,
                `Status: ${found.status}`,
                found.assigneeName ? `Assignee: ${found.assigneeName}` : null,
                found.acceptanceCriteria ? `Acceptance Criteria: ${found.acceptanceCriteria}` : null,
                found.summary ? `Summary: ${found.summary}` : null,
                found.body ? `\n${found.body}` : null
              ]
                .filter(Boolean)
                .join('\n')
            }
          : {})
      }
    }
  }

  return [botProvider, chatProvider, sopProvider, approvalProvider, taskProvider]
}

/** Registers all 12 Pelago entity reference providers onto `registry`. */
export function registerAllPelagoReferenceProviders(
  registry: PelagoReferenceRegistry,
  sources: PelagoReferenceDataSources
): PelagoReferenceRegistry {
  for (const provider of [
    ...createWorkspaceReferenceProviders(sources),
    ...createOrgReferenceProviders(sources),
    ...createKnowledgeReferenceProviders(sources)
  ]) {
    registry.register(provider)
  }
  return registry
}

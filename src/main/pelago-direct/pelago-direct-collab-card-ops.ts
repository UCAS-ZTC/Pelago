// Dashboard card upsert and workspace file-change UI refresh helpers for Pelago Direct collaboration services.
import { join, resolve } from 'node:path'
import type { Bot } from '../../shared/bot-types'
import { isBotGroupMemberSession } from '../../shared/bots/bot-group'
import { isPelagoDigestCardId } from '../../shared/ztc-bots/pelago-operating-digest'
import { effectiveBotAuthority } from '../../shared/ztc-bots/pelago-org-authority'
import { normalizeBotOrg } from '../../shared/ztc-bots/pelago-org-tree'
import {
  ZTC_CARD_SHARED_OWNER_ID,
  ZtcCardUpsertParams,
  type ZtcCardBlock
} from '../../shared/ztc-cards/ztc-card-schema'
import { runtimeBotGroups } from '../bots/bot-group-runtime'
import { botsRootFolder } from '../bots/bot-home'
import { readZtcSharedDefaults } from '../bots/ztc-shared/ztc-shared-defaults-and-skills'
import { isDescendantOrEqual } from '../filesystem/local-file-io/filesystem-path-containment'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import type { PelagoDirectCollabServices } from './pelago-direct-collab-types'
import { collectActiveModelFabricVaultSecrets } from './pelago-direct-model-catalog'
import { scrubDirectToolText } from './pelago-direct-output-sanitizer'

const RESERVED_DIRECTIVE_CARD_PREFIX = /^directive-/i

export function notifyCollabWorkspaceFileChanged(
  runtime: OrcaRuntimeService,
  input: { sessionId: string; path: string; cwd?: string }
): void {
  const { sessionId, path, cwd } = input
  try {
    if (!runtime.bots.enabled()) {
      return
    }
    const normalizedPath = path.trim()
    const absTarget = normalizedPath
      ? cwd?.trim()
        ? resolve(cwd.trim(), normalizedPath)
        : resolve(normalizedPath)
      : ''
    const deptsRoot = resolve(join(botsRootFolder(), '_departments'))
    const touchesDept = Boolean(absTarget && isDescendantOrEqual(absTarget, deptsRoot))
    const isGroupSess = isBotGroupMemberSession(sessionId)
    const groupIds = new Set<string>()
    if (isGroupSess || absTarget) {
      const allGroups = runtimeBotGroups(runtime).store.list()
      const folderById = absTarget
        ? new Map(runtime.listFolderWorkspaces().map((fw) => [fw.id, fw.folderPath]))
        : null
      for (const group of allGroups) {
        if (isGroupSess) {
          const inRoot = group.members.some((m) => m.sessionId === sessionId)
          const inThread = (group.threads ?? []).some((th) =>
            th.members.some((m) => m.sessionId === sessionId)
          )
          if (inRoot || inThread) {
            groupIds.add(group.id)
          }
        }
        if (absTarget && folderById) {
          const folderPath = folderById.get(group.folderWorkspaceId)
          if (folderPath && isDescendantOrEqual(absTarget, resolve(folderPath))) {
            groupIds.add(group.id)
          }
        }
      }
    }
    if (groupIds.size > 0) {
      runtime.notifyBotsChanged({ kinds: ['groups'], groupIds: [...groupIds] })
    }
    if (touchesDept) {
      runtime.notifyBotsChanged({ kinds: ['org'] })
    }
  } catch {
    // Best-effort UI refresh notification; never block tool completion.
  }
}

export async function upsertCollabDashboardCard(
  runtime: OrcaRuntimeService,
  callerBot: Bot,
  input: Parameters<PelagoDirectCollabServices['upsertDashboardCard']>[1]
): ReturnType<PelagoDirectCollabServices['upsertDashboardCard']> {
  const trimmedCardId = input.cardId.trim()
  if (
    RESERVED_DIRECTIVE_CARD_PREFIX.test(trimmedCardId) ||
    isPelagoDigestCardId(trimmedCardId) !== null
  ) {
    throw new Error(
      `Card ID "${trimmedCardId}" is reserved for server-managed briefings or operating digests.`
    )
  }
  const vaultSecrets = await collectActiveModelFabricVaultSecrets().catch(() => [])
  const scrub = (s: string) => scrubDirectToolText(s, vaultSecrets)
  const isShared = input.shared === true
  if (isShared) {
    const defaults = await readZtcSharedDefaults().catch(() => null)
    const auth = effectiveBotAuthority(callerBot, defaults?.governancePolicy ?? 'approval')
    if (!auth.manageSharedHub || auth.requiresOwnerApprovalForGlobalConfig) {
      throw new Error(
        'Publishing shared company briefing cards requires authority over the company settings (restricted under Mode C).'
      )
    }
  }
  const ownerBotId = isShared ? ZTC_CARD_SHARED_OWNER_ID : callerBot.id
  const existing = await runtime.botCards.get(ownerBotId, trimmedCardId).catch(() => null)
  if (
    isShared &&
    existing &&
    normalizeBotOrg(callerBot).role !== 'chief' &&
    (existing.updatedByBotId === null || existing.updatedByBotId !== callerBot.id)
  ) {
    throw new Error(
      'Cannot overwrite an owner-created or another employee’s shared dashboard card.'
    )
  }
  const safeTitle = scrub(input.title)
  const safeSubtitle = input.subtitle ? scrub(input.subtitle) : undefined
  const safeMarkdown = input.markdown?.trim() ? scrub(input.markdown.trim()) : undefined
  const blocks: ZtcCardBlock[] = []
  if (input.metrics && input.metrics.length > 0) {
    blocks.push({
      type: 'metrics',
      items: input.metrics.slice(0, 12).map((m) => ({
        label: scrub(m.label),
        value: scrub(m.value),
        ...(m.delta ? { delta: scrub(m.delta) } : {}),
        ...(m.trend ? { trend: m.trend } : {})
      }))
    })
  }
  if (safeMarkdown) {
    blocks.push({ type: 'markdown', content: safeMarkdown })
  }
  if (blocks.length === 0) {
    blocks.push({ type: 'markdown', content: safeSubtitle || safeTitle })
  }
  const validated = ZtcCardUpsertParams.parse({
    cardId: trimmedCardId,
    title: safeTitle,
    ...(safeSubtitle ? { subtitle: safeSubtitle } : {}),
    ...(input.status ? { status: input.status } : {}),
    ...(input.span ? { span: input.span } : {}),
    ...(input.tags ? { tags: input.tags.slice(0, 6).map(scrub) } : {}),
    shared: isShared,
    blocks
  })
  const card = await runtime.botCards.upsert({
    cardId: validated.cardId,
    ownerBotId,
    title: validated.title,
    subtitle: validated.subtitle,
    status: validated.status,
    span: validated.span,
    tags: validated.tags,
    blocks: validated.blocks,
    actions: [],
    evidence: null,
    updatedByBotId: callerBot.id
  })
  return {
    ok: true,
    cardId: card.cardId,
    ownerBotId: card.ownerBotId,
    version: card.version,
    status: card.status
  }
}

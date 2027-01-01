// Verifies that an outside tool named in `approval_request --kind use-tool` exists and actually blocks this employee.
import type { Bot } from '../../../shared/bot-types'
import { ztcBotHostMcpEnabled } from '../../../shared/ztc-bot-host-mcp-default'
import { resolveEffectiveWebAccessPolicy } from '../../../shared/ztc-bots/pelago-web-access-policy'
import { readHostEntries } from '../../mcp-servers/mcp-host-list'
import { mcpHostListFolder } from '../../mcp-servers/mcp-host-list-folder'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { isCallerAuthorizedForVaultEntry } from '../pelago-vault/pelago-credential-vault-proxy-resolver'
import { getHostPelagoCredentialVaultStore } from '../pelago-vault/pelago-credential-vault-store'
import { readZtcSharedDefaults } from '../ztc-shared/ztc-shared-defaults-and-skills'
import {
  formatAmbiguousToolRefusal,
  formatUnrecognizedToolRefusal,
  matchUseToolCandidates,
  type UseToolCandidate
} from './pelago-matter-request-tool-match'
import type {
  UnverifiedMatterRequestTarget,
  VerifiedMatterRequestTarget
} from './pelago-matter-request-verify'

export async function collectUseToolCandidates(
  runtime: OrcaRuntimeService,
  bot: Bot
): Promise<UseToolCandidate[]> {
  const candidates: UseToolCandidate[] = []
  const defaults = await readZtcSharedDefaults().catch(() => null)
  const webPolicy = resolveEffectiveWebAccessPolicy(defaults, bot)

  // Unified web + browser capability: one approval covers web search, webpage reading, and built-in browser navigation.
  candidates.push({
    targetKind: 'tool_web',
    canonicalTarget: 'web',
    requestName: 'web',
    displayTarget: 'Controlled web access',
    blocked: !webPolicy.enabled,
    alreadyAllowedMessage:
      'You already have permission to use web search, webpage reading, and the built-in browser; use them directly without an approval request.',
    listableWhenUnknown: true,
    matchNames: ['web', 'browser']
  })

  // Host MCP tool servers (company-installed tools, safe to list when blocked).
  try {
    const mcpEntries = (await readHostEntries(mcpHostListFolder())).entries
    for (const entry of mcpEntries) {
      const disabledForBot =
        !ztcBotHostMcpEnabled(bot.hostMcpServers) ||
        (bot.disabledHostMcpIds ?? []).includes(entry.id)
      candidates.push({
        targetKind: 'tool_mcp',
        canonicalTarget: entry.id,
        requestName: entry.server.name,
        displayTarget: `MCP tool server "${entry.server.name}"`,
        blocked: disabledForBot,
        alreadyAllowedMessage: `You already have access to tool server "${entry.server.name}"; use its tools directly without an approval request.`,
        listableWhenUnknown: true,
        matchNames: [entry.id, entry.server.name]
      })
    }
  } catch {
    // Ignore MCP list read failure.
  }

  // External A2A partner teams.
  try {
    const snap = await runtime.pelagoA2a?.getSnapshot?.()
    for (const peer of snap?.peers ?? []) {
      candidates.push({
        targetKind: 'tool_a2a',
        canonicalTarget: peer.peerId,
        requestName: peer.name,
        displayTarget: `Partner team "${peer.name}"`,
        blocked: !peer.enabled,
        alreadyAllowedMessage: `Partner team "${peer.name}" is already enabled; call a2a_delegate directly.`,
        listableWhenUnknown: true,
        matchNames: [peer.peerId, peer.name]
      })
    }
  } catch {
    // Ignore A2A list failure.
  }

  // Saved web services & SSH servers in Credential Vault.
  // Never enumerate unauthorized vault secrets or server addresses when `what` is unrecognized.
  try {
    const store = getHostPelagoCredentialVaultStore()
    const entries = (await store.listEntries()).entries
    const departments = await runtime.pelagoOrg.listDepartments().catch(() => [])
    const deptIds = bot.org?.departmentId
      ? [bot.org.departmentId]
      : departments.filter((d) => d.headBotId === bot.id).map((d) => d.deptId)
    for (const entry of entries) {
      const alreadyAllowed = isCallerAuthorizedForVaultEntry(entry, {
        botId: bot.id,
        botName: bot.name,
        departmentIds: deptIds
      })
      candidates.push({
        targetKind: entry.computer ? 'tool_server' : 'tool_vault',
        canonicalTarget: entry.id,
        requestName: entry.alias?.trim() || entry.label,
        displayTarget: entry.computer ? `Saved server "${entry.label}"` : `Saved service "${entry.label}"`,
        blocked: !alreadyAllowed,
        alreadyAllowedMessage: `You already have permission to use "${entry.label}"; call it directly without an approval request.`,
        listableWhenUnknown: false,
        ownerOnlyApproval: entry.visibility === 'owner_only',
        matchNames: [entry.id, ...(entry.alias ? [entry.alias] : []), entry.label]
      })
    }
  } catch {
    // Vault unavailable; keep collected candidates.
  }

  return candidates
}

export async function verifyUseToolTarget(
  runtime: OrcaRuntimeService,
  bot: Bot,
  mainSessionId: string,
  rawWhat: string
): Promise<VerifiedMatterRequestTarget | UnverifiedMatterRequestTarget> {
  const what = rawWhat.trim()
  const activeDelegation = await runtime.pelagoOrg
    .findActiveDelegationForSession(mainSessionId)
    .catch(() => null)
  const delegationId =
    activeDelegation && activeDelegation.assigneeBotId === bot.id
      ? activeDelegation.delegationId
      : null

  const candidates = await collectUseToolCandidates(runtime, bot)
  const { exact, mentioned } = matchUseToolCandidates(what, candidates)

  const resolvedList = exact.length === 1 ? exact : mentioned
  if (resolvedList.length > 1) {
    return {
      ok: false,
      message: formatAmbiguousToolRefusal(what, bot.agent, resolvedList, mainSessionId)
    }
  }
  const chosen = resolvedList[0]
  if (!chosen) {
    return {
      ok: false,
      message: formatUnrecognizedToolRefusal(what, bot.agent, candidates, mainSessionId)
    }
  }
  if (!chosen.blocked) {
    return { ok: false, message: chosen.alreadyAllowedMessage }
  }
  return {
    ok: true,
    boundary: 'outside_tool',
    targetKind: chosen.targetKind,
    canonicalTarget: chosen.canonicalTarget,
    displayTarget: chosen.displayTarget,
    delegationId,
    pipelineRunId: null,
    ...(chosen.ownerOnlyApproval ? { ownerOnlyApproval: true } : {})
  }
}

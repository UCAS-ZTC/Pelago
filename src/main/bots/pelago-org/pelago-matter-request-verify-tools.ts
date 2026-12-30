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
import type {
  UnverifiedMatterRequestTarget,
  VerifiedMatterRequestTarget
} from './pelago-matter-request-verify'

const WEB_SYNONYMS = new Set(['web', 'web_search', 'web_fetch', 'web-search', 'web-fetch', '\u8054\u7f51'])
const BROWSER_SYNONYMS = new Set([
  'browser',
  'browser_open',
  'browser_snapshot',
  'browser_click',
  'browser_type',
  'browser_scroll',
  'browser_screenshot',
  '\u6d4f\u89c8\u5668'
])

export async function verifyUseToolTarget(
  runtime: OrcaRuntimeService,
  bot: Bot,
  mainSessionId: string,
  rawWhat: string
): Promise<VerifiedMatterRequestTarget | UnverifiedMatterRequestTarget> {
  const what = rawWhat.trim()
  const lower = what.toLowerCase()
  const stripped = lower.replace(/^(?:vault|server|mcp|a2a):/, '').trim()
  const activeDelegation = await runtime.pelagoOrg
    .findActiveDelegationForSession(mainSessionId)
    .catch(() => null)
  const delegationId =
    activeDelegation && activeDelegation.assigneeBotId === bot.id
      ? activeDelegation.delegationId
      : null
  const defaults = await readZtcSharedDefaults().catch(() => null)
  const webPolicy = resolveEffectiveWebAccessPolicy(defaults, bot)

  if (WEB_SYNONYMS.has(lower)) {
    if (webPolicy.enabled) {
      return {
        ok: false,
        message: 'You already have permission to use web search and web fetch; use them directly without an approval request.'
      }
    }
    return {
      ok: true,
      boundary: 'outside_tool',
      targetKind: 'tool_web',
      canonicalTarget: 'web',
      displayTarget: 'Controlled web access (web_search / web_fetch)',
      delegationId,
      pipelineRunId: null
    }
  }

  if (BROWSER_SYNONYMS.has(lower)) {
    if (webPolicy.enabled) {
      return {
        ok: false,
        message: 'You already have permission to use the controlled browser; use it directly without an approval request.'
      }
    }
    return {
      ok: true,
      boundary: 'outside_tool',
      targetKind: 'tool_browser',
      canonicalTarget: 'browser',
      displayTarget: 'Controlled built-in browser',
      delegationId,
      pipelineRunId: null
    }
  }

  // Saved web services & SSH servers in Credential Vault.
  try {
    const store = getHostPelagoCredentialVaultStore()
    const entries = (await store.listEntries()).entries
    const match = entries.find(
      (e) =>
        e.id.toLowerCase() === stripped ||
        e.alias?.toLowerCase() === stripped ||
        e.label.toLowerCase() === stripped
    )
    if (match) {
      const departments = await runtime.pelagoOrg.listDepartments().catch(() => [])
      const deptIds = bot.org?.departmentId
        ? [bot.org.departmentId]
        : departments.filter((d) => d.headBotId === bot.id).map((d) => d.deptId)
      const alreadyAllowed = isCallerAuthorizedForVaultEntry(match, {
        botId: bot.id,
        botName: bot.name,
        departmentIds: deptIds
      })
      if (alreadyAllowed) {
        return {
          ok: false,
          message: `You already have permission to use "${match.label}"; call it directly without an approval request.`
        }
      }
      return {
        ok: true,
        boundary: 'outside_tool',
        targetKind: match.computer ? 'tool_server' : 'tool_vault',
        canonicalTarget: match.id,
        displayTarget: match.computer ? `Saved server "${match.label}"` : `Saved service "${match.label}"`,
        delegationId,
        pipelineRunId: null,
        ownerOnlyApproval: match.visibility === 'owner_only'
      }
    }
  } catch {
    // Vault unavailable; fall through to MCP/A2A lookup.
  }

  // Host MCP tool servers.
  try {
    const mcpEntries = (await readHostEntries(mcpHostListFolder())).entries
    const mcpMatch = mcpEntries.find(
      (e) => e.id.toLowerCase() === stripped || e.server.name.toLowerCase() === stripped
    )
    if (mcpMatch) {
      const disabledForBot =
        !ztcBotHostMcpEnabled(bot.hostMcpServers) ||
        (bot.disabledHostMcpIds ?? []).includes(mcpMatch.id)
      if (!disabledForBot) {
        return {
          ok: false,
          message: `You already have access to tool server "${mcpMatch.server.name}"; use its tools directly without an approval request.`
        }
      }
      return {
        ok: true,
        boundary: 'outside_tool',
        targetKind: 'tool_mcp',
        canonicalTarget: mcpMatch.id,
        displayTarget: `MCP tool server "${mcpMatch.server.name}"`,
        delegationId,
        pipelineRunId: null
      }
    }
  } catch {
    // Ignore MCP list read failure.
  }

  // External A2A peers.
  try {
    const snap = await runtime.pelagoA2a?.getSnapshot?.()
    const peerMatch = (snap?.peers ?? []).find(
      (p) => p.peerId.toLowerCase() === stripped || p.name.toLowerCase() === stripped
    )
    if (peerMatch) {
      if (peerMatch.enabled) {
        return {
          ok: false,
          message: `Partner team "${peerMatch.name}" is already enabled; call a2a_delegate directly.`
        }
      }
      return {
        ok: true,
        boundary: 'outside_tool',
        targetKind: 'tool_a2a',
        canonicalTarget: peerMatch.peerId,
        displayTarget: `Partner team "${peerMatch.name}"`,
        delegationId,
        pipelineRunId: null
      }
    }
  } catch {
    // Ignore A2A list failure.
  }

  return {
    ok: false,
    message: `No blocked tool, saved service, server, or MCP server matching "${what}" was found, so no approval sheet was created.`
  }
}

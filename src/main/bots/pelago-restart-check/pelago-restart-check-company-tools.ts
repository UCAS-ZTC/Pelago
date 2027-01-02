// `company_tool` category for Pelago self-check: recorded states + existing remote-only checks.
// Never launches local stdio programs, never reads or prints secrets, and only flags Google when account itself is disconnected.
import type { BotToolProblem, BotToolServer } from '../../../shared/bot-tools'
import type { Bot } from '../../../shared/bot-types'
import { LOCAL_EXECUTION_HOST_ID } from '../../../shared/execution-host/execution-host'
import { botGoogleAccess, botMayUseGoogleAccount } from '../../../shared/google/google-bot-accounts'
import type { GoogleAccountView } from '../../../shared/google/google-connect-types'
import type {
  PelagoCompanyToolProblem,
  PelagoCompanyToolRow
} from '../../../shared/ztc-bots/pelago-company-tool'
import type { PelagoCredentialVaultSummary } from '../../../shared/ztc-bots/pelago-credential-vault-schema'
import type {
  PelagoRestartCheckFinding,
  PelagoRestartCheckUncheckedItem,
  PelagoRestartCheckUncheckedPart
} from '../../../shared/ztc-bots/pelago-restart-check-contract'
import type { HostEntry } from '../../mcp-servers/mcp-host-list'
import { lineOfEntry, titleOfServer } from '../pelago-company-tools/pelago-company-tool-list'
import type { CompanyToolRef } from '../pelago-company-tools/pelago-company-tool-state'
import { restartCheckFingerprint, sanitizeRestartCheckText } from './pelago-restart-check-sanitize'
import { UncheckedToolItems } from './pelago-restart-check-unchecked-tools'

export type RecordedCompanyToolStatus = {
  state: PelagoCompanyToolRow['state']
  problem: PelagoCompanyToolProblem | null
  checkedAt: number | null
  /** Nobody could reach it since then and nobody used it for a week. */
  restsSince?: number | null
}

export type CompanyToolsCheckDeps = {
  listVaultEntries: () => Promise<readonly PelagoCredentialVaultSummary[] | null>
  listHostMcpEntries: () => Promise<readonly HostEntry[] | null>
  readRecordedToolStates: (refs: readonly CompanyToolRef[]) => Promise<readonly RecordedCompanyToolStatus[] | null>
  checkHostRemoteMcpProblems: (signal: AbortSignal) => Promise<Record<string, BotToolProblem> | null>
  listGoogleAccounts: () => Promise<readonly GoogleAccountView[] | null>
  readBotTools: (bot: Bot) => Promise<readonly BotToolServer[] | null>
  checkBotRemoteProblems: (bot: Bot, signal: AbortSignal) => Promise<Record<string, BotToolProblem> | null>
}

const TOOL_ITEM_KIND = {
  tool_server: 'tool',
  web_service: 'web_service',
  computer: 'server'
} as const

const EMPTY_NAMES = {
  employees: new Map<string, string>(),
  departments: new Map<string, string>()
}

/** A Google sign-in is renewed in the settings of an employee who uses it; nowhere else is a place for it. */
function googleTarget(
  disconnected: readonly GoogleAccountView[],
  bots: readonly Bot[]
): PelagoRestartCheckFinding['actionTarget'] {
  const local = bots.filter((bot) => !bot.paused && bot.hostId === LOCAL_EXECUTION_HOST_ID)
  const user =
    local.find((bot) =>
      disconnected.some(({ email }) => botMayUseGoogleAccount(botGoogleAccess(bot), email))
    ) ?? local[0]
  return user
    ? { kind: 'employee_settings', botId: user.id, place: 'connectors' }
    : { kind: 'company_tools', subTab: 'providers' }
}

export async function collectCompanyToolFindings(
  input: { bots: readonly Bot[] | null; now: number },
  deps: CompanyToolsCheckDeps,
  signal: AbortSignal,
  /** Told what is being asked right now, so that a check that runs out of time can say what it did not get to. */
  onPending?: (pending: PelagoRestartCheckUncheckedItem[]) => void
): Promise<{
  findings: PelagoRestartCheckFinding[]
  uncheckedParts: PelagoRestartCheckUncheckedPart[]
}> {
  const { bots, now } = input
  const unchecked = new UncheckedToolItems(signal, onPending)
  const nameOf = (bot: Bot): string => sanitizeRestartCheckText(bot.name, 60) || bot.id
  const activeLocal = (bots ?? []).filter((b) => !b.paused && b.hostId === LOCAL_EXECUTION_HOST_ID)
  // Asked last, so they stay open whatever the time runs out for before.
  const toolsOfAll = activeLocal.map((bot) => ({ kind: 'employee_tools' as const, employeeName: nameOf(bot) }))
  unchecked.asking([{ kind: 'shared_list' }, { kind: 'connected_list' }, { kind: 'google' }, ...toolsOfAll])
  const [vaultEntries, hostMcpEntries, googleAccounts] = await Promise.all([
    deps.listVaultEntries().catch(() => null),
    deps.listHostMcpEntries().catch(() => null),
    deps.listGoogleAccounts().catch(() => null)
  ])

  const findings: PelagoRestartCheckFinding[] = []
  const seenIds = new Set<string>()

  const addFinding = (finding: PelagoRestartCheckFinding) => {
    if (seenIds.has(finding.id)) {
      return
    }
    seenIds.add(finding.id)
    findings.push(finding)
  }

  // 1. Metadata + recorded status of shared vault tools (API / SSH) and host MCP servers.
  const refs: { ref: CompanyToolRef; name: string; missingKey: boolean }[] = []
  if (vaultEntries === null) {
    unchecked.add({ kind: 'shared_list' })
  } else {
    for (const entry of vaultEntries) {
      const line = lineOfEntry(entry, EMPTY_NAMES)
      if (!line) {
        continue
      }
      refs.push({
        ref: line.tool,
        name: sanitizeRestartCheckText(line.name, 60) || entry.id,
        missingKey: line.state?.state === 'fails'
      })
    }
  }
  if (hostMcpEntries === null) {
    unchecked.add({ kind: 'connected_list' })
  } else {
    for (const entry of hostMcpEntries) {
      refs.push({
        ref: { kind: 'tool_server', id: entry.id },
        name: sanitizeRestartCheckText(titleOfServer(entry), 60) || entry.id,
        missingKey: false
      })
    }
  }

  if (refs.length > 0) {
    unchecked.asking([{ kind: 'last_states' }, ...toolsOfAll])
    const recorded = await deps.readRecordedToolStates(refs.map((r) => r.ref)).catch(() => null)
    if (recorded === null) {
      unchecked.add({ kind: 'last_states' })
    } else {
      for (let i = 0; i < refs.length; i += 1) {
        const item = refs[i]!
        const rec = recorded[i]
        const failed = item.missingKey || rec?.state === 'fails'
        if (!failed) {
          continue
        }
        const restsSince = item.ref.kind === 'tool_server' ? (rec?.restsSince ?? null) : null
        if (restsSince === null && rec?.problem === 'not_running') {
          // A program the owner opens when they need it is nothing to repair.
          continue
        }
        if (!item.missingKey && restsSince === null && (rec?.problem === 'unreachable' || rec?.problem === 'timed_out')) {
          unchecked.add(
            { kind: TOOL_ITEM_KIND[item.ref.kind], name: item.name },
            rec.problem === 'timed_out' ? 'timeout' : 'unreachable'
          )
          continue
        }
        const kind: PelagoRestartCheckFinding['kind'] =
          item.ref.kind === 'tool_server'
            ? 'company_tool_mcp_failed'
            : item.ref.kind === 'computer'
              ? 'company_tool_server_failed'
              : 'company_tool_api_failed'
        const subTab = item.ref.kind === 'tool_server' ? ('mcp' as const) : ('vault' as const)
        // One that rests is listed once: its mark stays the same for as long as nobody reaches it.
        const problemTag = item.missingKey ? 'secret_missing' : restsSince === null ? (rec?.problem ?? 'fails') : 'rests'
        addFinding({
          id: `tool:${item.ref.kind}:${item.ref.id}`,
          fingerprint: restartCheckFingerprint([kind, item.ref.id, problemTag]),
          category: 'company_tool',
          kind,
          subjectName: item.name,
          ...(restsSince === null ? {} : { restsSince }),
          actionTarget: { kind: 'company_tools', subTab, toolId: item.ref.id },
          detectedAt: now
        })
      }
    }
  }

  // 2. Existing remote-scope check for URL-based host MCP servers only (never launches local stdio).
  const remoteHostTools = (hostMcpEntries ?? [])
    .filter((entry) => 'url' in entry.server)
    .map((entry) => ({
      kind: 'tool' as const,
      name: sanitizeRestartCheckText(titleOfServer(entry), 60) || entry.id
    }))
  if (remoteHostTools.length > 0 && !signal.aborted) {
    unchecked.asking([...remoteHostTools, ...toolsOfAll])
    const remoteProblems = await deps.checkHostRemoteMcpProblems(signal).catch(() => null)
    if (remoteProblems === null) {
      remoteHostTools.forEach((tool) => unchecked.add(tool))
    } else {
      const nameById = new Map(
        (hostMcpEntries ?? []).map((entry) => [
          entry.id,
          sanitizeRestartCheckText(titleOfServer(entry), 60) || entry.id
        ])
      )
      for (const [id, problem] of Object.entries(remoteProblems)) {
        if (problem?.kind !== 'sign-in') {
          // This computer may just be offline, as right after waking up: nobody can say the tool is broken. A program
          // the owner has not opened was asked and is nothing to repair.
          if (problem?.kind === 'failed' && problem.why !== 'not_running') {
            unchecked.add(
              { kind: 'tool', name: nameById.get(id) ?? sanitizeRestartCheckText(id, 60) },
              problem.why === 'timed_out' ? 'timeout' : 'unreachable'
            )
          }
          continue
        }
        addFinding({
          id: `tool:tool_server:${id}`,
          fingerprint: restartCheckFingerprint(['company_tool_mcp_failed', id, problem.kind]),
          category: 'company_tool',
          kind: 'company_tool_mcp_failed',
          subjectName: nameById.get(id) ?? sanitizeRestartCheckText(id, 60),
          actionTarget: { kind: 'company_tools', subTab: 'mcp', toolId: id },
          detectedAt: now
        })
      }
    }
  }

  // 3. Google: ONLY disconnected accounts (`status === 'reconnect'`) count as broken (never unchecked/disabled services).
  if (googleAccounts === null) {
    unchecked.add({ kind: 'google' })
  } else {
    const disconnected = googleAccounts.filter((account) => account.status === 'reconnect')
    if (disconnected.length > 0) {
      addFinding({
        id: 'tool:google:disconnected',
        fingerprint: restartCheckFingerprint([
          'company_tool_google_disconnected',
          disconnected.length
        ]),
        category: 'company_tool',
        kind: 'company_tool_google_disconnected',
        subjectName: 'Google',
        affectedCount: disconnected.length,
        actionTarget: googleTarget(disconnected, bots ?? []),
        detectedAt: now
      })
    }
  }

  // 4. Active local employees' own remote (URL-only) external tools needing re-login.
  for (const [index, bot] of activeLocal.entries()) {
    if (signal.aborted) {
      toolsOfAll.slice(index).forEach((left) => unchecked.add(left))
      break
    }
    unchecked.asking(toolsOfAll.slice(index))
    const botName = nameOf(bot)
    const botTools = await deps.readBotTools(bot).catch(() => null)
    if (botTools === null) {
      unchecked.add({ kind: 'employee_tools', employeeName: botName })
      continue
    }
    const remoteTools = botTools.filter((tool) => 'url' in tool)
    if (remoteTools.length === 0) {
      continue
    }
    const problems = await deps.checkBotRemoteProblems(bot, signal).catch(() => null)
    if (problems === null) {
      unchecked.add({ kind: 'employee_tools', employeeName: botName })
      continue
    }
    for (const [toolName, problem] of Object.entries(problems)) {
      if (problem?.kind !== 'sign-in') {
        // This computer may just be offline, as right after waking up: nobody can say the tool is broken.
        if (problem?.kind === 'failed') {
          unchecked.add(
            { kind: 'employee_tool', name: sanitizeRestartCheckText(toolName, 48), employeeName: botName },
            problem.why === 'timed_out' ? 'timeout' : 'unreachable'
          )
        }
        continue
      }
      addFinding({
        id: `tool:bot:${bot.id}:${toolName}`,
        fingerprint: restartCheckFingerprint([
          'employee_tool_sign_in_required',
          bot.id,
          toolName,
          problem.kind
        ]),
        category: 'company_tool',
        kind: 'employee_tool_sign_in_required',
        subjectName: botName,
        relatedName: sanitizeRestartCheckText(toolName, 48),
        actionTarget: { kind: 'employee_settings', botId: bot.id, place: 'connectors' },
        detectedAt: now
      })
    }
  }

  const items = unchecked.list()
  const uncheckedParts: PelagoRestartCheckUncheckedPart[] =
    items.length > 0
      ? [{ source: 'company_tools', reason: signal.aborted ? 'timeout' : 'read_failed', items }]
      : []
  return { findings, uncheckedParts }
}

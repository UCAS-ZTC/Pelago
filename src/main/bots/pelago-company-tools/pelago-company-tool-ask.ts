// An employee hands in a tool for the whole company. The owner is asked with one sheet in every mode, since their
// key is spent; the call waits for the answer. The sheet outlives the call: a later yes still saves the tool.
import type { Bot } from '../../../shared/bot-types'
import type { PelagoCompanyToolDraft, PelagoCompanyToolSaved } from '../../../shared/ztc-bots/pelago-company-tool'
import {
  PELAGO_COMPANY_TOOL_ACTION,
  readCompanyToolRequest,
  type PelagoCompanyToolRequest
} from '../../../shared/ztc-bots/pelago-company-tool-request'
import type { PelagoApprovalNotice } from '../../../shared/agent-session/journal/pelago-approval-notice'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { ztcBotHostMcpEnabled } from '../../../shared/ztc-bot-host-mcp-default'
import { randomUUID } from 'node:crypto'
import { readHostEntries } from '../../mcp-servers/mcp-host-list'
import { mainSessionOf } from '../pelago-model-routing/pelago-model-subrun-slots'
import {
  registerExecutionApprovalWaiter,
  resolveExecutionApprovalWaiter
} from '../pelago-org/pelago-exec-approval-registry'
import { takeCompanyToolResult } from './pelago-company-tool-approved'
import { companyToolContext, type CompanyToolContext } from './pelago-company-tool-context'
import { parseCompanyToolDraft, type CompanyDirectory } from './pelago-company-tool-draft'
import { PelagoCompanyToolError } from './pelago-company-tool-error'
import { checkCompanyTool } from './pelago-company-tool-save'
import { companyToolKey, findSameTool } from './pelago-company-tool-same'
import { secretGoesTo } from './pelago-company-tool-secrets'
import { COMPANY_TOOL_WORDS } from './pelago-company-tool-words'

export type CompanyToolAsker = {
  bot: Bot
  sessionId: string
  signal?: AbortSignal
  /** The chat's own line about a request that waits or was answered. */
  onNotice?: (text: string, notice?: PelagoApprovalNotice) => void
}

async function directoryOf(runtime: OrcaRuntimeService): Promise<CompanyDirectory> {
  const departments = await runtime.pelagoOrg.listDepartments()
  return {
    employees: runtime.bots.list().map(({ id, name }) => ({ id, name })),
    departments: departments.map(({ deptId, name }) => ({ id: deptId, name }))
  }
}

function namesFor({ forWhom }: PelagoCompanyToolDraft, { employees, departments }: CompanyDirectory): string[] {
  const named = (ids: readonly string[], known: CompanyDirectory['employees']): string[] =>
    ids.map((id) => known.find((entry) => entry.id === id)?.name ?? id)
  return forWhom.who === 'everyone'
    ? []
    : forWhom.who === 'departments'
      ? named(forWhom.departmentIds, departments)
      : named(forWhom.employeeIds, employees)
}

const quotedArg = (arg: string): string => (/^[\w@%+=:,./\\-]+$/.test(arg) ? arg : JSON.stringify(arg))

function wholeCommand(draft: PelagoCompanyToolDraft): string | null {
  if (draft.kind !== 'tool_server' || draft.run.by !== 'command') {
    return null
  }
  const { command, args, env, cwd } = draft.run
  return [
    ...Object.entries(env ?? {}).map(([name, text]) => `${name}=${quotedArg(text)}`),
    quotedArg(command),
    ...args.map(quotedArg),
    ...(cwd ? [`(in ${cwd})`] : [])
  ].join(' ')
}

async function changedTool(
  draft: PelagoCompanyToolDraft,
  context: CompanyToolContext
): Promise<PelagoCompanyToolRequest['changes']> {
  if (!draft.id) {
    const same = await findSameTool(draft, context)
    if (same) {
      throw new PelagoCompanyToolError(
        'id',
        `this tool exists already: "${same.name}". Employees can use it as it is. To change it, send the draft again with "id":"${same.id}"; without a new "secretRef" its saved password stays.`
      )
    }
    return null
  }
  if (draft.kind === 'tool_server') {
    const found = (await readHostEntries(context.listFolder)).entries.find(
      (entry) => entry.id === draft.id || entry.server.name === draft.id
    )
    return found ? { id: found.id, name: found.server.name } : null
  }
  const found = (await context.store.listEntries()).entries.find(({ id, alias }) => id === draft.id || alias === draft.id)
  return found ? { id: found.id, name: found.label } : null
}

/** A corrected draft takes the place of the one that still waits. */
async function withdrawEarlier(runtime: OrcaRuntimeService, botId: string, draft: PelagoCompanyToolDraft): Promise<void> {
  for (const waiting of await runtime.pelagoOrg.listProposals('pending', 200)) {
    const request = waiting.action === PELAGO_COMPANY_TOOL_ACTION ? readCompanyToolRequest(waiting.payloadJson) : null
    if (request && waiting.actorBotId === botId && companyToolKey(request.draft) === companyToolKey(draft)) {
      const closed = await runtime.pelagoOrg.decideProposal(
        waiting.proposalId,
        'rejected',
        'Replaced by a newer request of the same employee.',
        { silent: true }
      )
      if (closed) {
        runtime.pelagoOrg.notifyProposalDecided(closed)
        resolveExecutionApprovalWaiter(waiting.proposalId, { approved: false, interrupted: true })
      }
    }
  }
}

function howToUseIt({ kind, id, name }: PelagoCompanyToolSaved): string {
  switch (kind) {
    case 'computer':
      return `Employees find it with vault_list_credentials as "${name}" (${id}) and work on it with server_run and server_copy; on Antigravity and Codex: \`pelago bot vault list\`, \`pelago bot server run\`, \`pelago bot server copy\`.`
    case 'web_service':
      return `Employees find it with vault_list_credentials as "${name}" (${id}) and call it with vault_http_request, credential_ref "${id}"; on Antigravity and Codex: \`pelago bot vault list\`, \`pelago bot vault request --credential ${id}\`.`
    case 'tool_server':
      return `Employees get its tools under the server name "${name}" (mcp__${name}__<tool>) with their next message.`
  }
}

/** Employees who may use it but have tool servers switched off. */
function withoutToolServers(runtime: OrcaRuntimeService, draft: PelagoCompanyToolDraft): string {
  const { forWhom } = draft
  const off =
    draft.kind === 'tool_server'
      ? runtime.bots
          .list()
          .filter((bot) => !ztcBotHostMcpEnabled(bot.hostMcpServers))
          .filter((bot) => forWhom.who !== 'employees' || forWhom.employeeIds.includes(bot.id))
          .map(({ name }) => name)
      : []
  return off.length > 0 ? ` Not for ${off.join(', ')}: tool servers are switched off in their settings.` : ''
}

export async function addCompanyToolForEmployee(
  runtime: OrcaRuntimeService,
  { bot, sessionId, signal, onNotice }: CompanyToolAsker,
  given: unknown
): Promise<string> {
  const mainSessionId = mainSessionOf(sessionId)
  if (runtime.pelagoPipelines?.hasActivePipelinesForSession?.(mainSessionId)) {
    throw new Error('A step of a workflow cannot add tools for the company. Do it in a chat with the owner.')
  }
  const context = companyToolContext(runtime, signal)
  const directory = await directoryOf(runtime)
  const draft = parseCompanyToolDraft(given, directory)
  const changes = await changedTool(draft, context)
  const { isHostKnown } = await checkCompanyTool(draft, context)
  const payload: PelagoCompanyToolRequest = {
    kind: 'company_tool',
    draft,
    forWhomNames: namesFor(draft, directory),
    secretGoesTo: secretGoesTo(draft),
    unknownHost: !isHostKnown,
    command: wholeCommand(draft),
    changes,
    sessionId,
    ...(mainSessionId === sessionId ? {} : { mainSessionId })
  }
  await withdrawEarlier(runtime, bot.id, draft)
  signal?.throwIfAborted()

  const words = COMPANY_TOOL_WORDS[context.locale]
  const summary = changes ? words.change(draft.kind, changes.name) : words.save(draft.kind, draft.name)
  const proposalId = `P-${randomUUID().slice(0, 8)}`
  // Before the sheet is stored, so that an answer at once finds the call waiting.
  const waiter = registerExecutionApprovalWaiter({
    proposalId,
    sessionId,
    botId: bot.id,
    action: PELAGO_COMPANY_TOOL_ACTION,
    fingerprint: proposalId,
    ...(signal ? { signal } : {})
  })
  try {
    await runtime.pelagoOrg.createProposal({
      proposalId,
      actorBotId: bot.id,
      actorBotName: bot.name,
      action: PELAGO_COMPANY_TOOL_ACTION,
      targetId: draft.name,
      summary,
      reason: null,
      payloadJson: JSON.stringify(payload)
    })
  } catch (error) {
    waiter.cancel()
    throw error
  }
  const tell = (state: PelagoApprovalNotice['state'], text: string): void =>
    onNotice?.(`${text} (${PELAGO_COMPANY_TOOL_ACTION}): ${summary}.`, { proposalId, state, purpose: summary })
  tell('waiting', 'Waiting for Founder approval')

  const answer = await waiter.promise
  if (answer.interrupted) {
    return `The owner has not answered yet. The request (${proposalId}) stays open for them; when they say yes, Pelago saves the tool. Do not send it again.`
  }
  if (!answer.approved) {
    tell('rejected', 'Rejected')
    throw new Error(`The owner said no (${proposalId})${answer.note ? `: ${answer.note}` : ' and gave no reason'}. Nothing was saved.`)
  }
  tell('approved', 'Approved')
  const saved = await takeCompanyToolResult(proposalId)
  if (!saved) {
    return `The owner said yes and "${draft.name}" is saved.`
  }
  return [
    `The owner said yes. ${changes ? 'Changed' : 'Saved'} for ${payload.forWhomNames.join(', ') || 'every employee, also those hired later'}: "${saved.name}".${answer.note ? ` The owner wrote: ${answer.note}` : ''}`,
    saved.tried.ok
      ? `Tried at once: ${saved.tried.words}`
      : `It is kept, but the first try failed: ${saved.tried.words}`,
    `${howToUseIt(saved)}${withoutToolServers(runtime, draft)}`,
    'Tell the owner the result in one or two plain sentences.'
  ].join('\n')
}

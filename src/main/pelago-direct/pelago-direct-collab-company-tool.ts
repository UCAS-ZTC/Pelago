// The native `company_tool_add` call, handed to the host.
import type { CompanyToolAsker } from '../bots/pelago-company-tools/pelago-company-tool-ask'
import type { PelagoDirectCollabCaller, PelagoDirectCollabServices } from './pelago-direct-collab-types'

export async function addCompanyToolFor(
  caller: PelagoDirectCollabCaller,
  args: Record<string, unknown>,
  ctx: Pick<CompanyToolAsker, 'signal' | 'onNotice'> & { services?: PelagoDirectCollabServices }
): Promise<Record<string, unknown>> {
  if (!ctx.services?.addCompanyTool) {
    throw new Error('Tools for the company cannot be added in this session.')
  }
  // Some models leave the frame out and hand in the fields themselves.
  const draft = args.draft ?? (typeof args.kind === 'string' ? args : undefined)
  return ctx.services.addCompanyTool(caller, { draft, signal: ctx.signal, onNotice: ctx.onNotice })
}

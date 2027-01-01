// Connected tools a task asked for that were still starting, or could not be reached, while it was done, and that the
// work did without. A tool that starts late is no fault of the employee, so
// nobody is asked about it; whoever reads the result sees that it was not used.
import type { Bot } from '../../../shared/bot-types'
import { ztcBotHostMcpEnabled } from '../../../shared/ztc-bot-host-mcp-default'
import { mcpHostListFolder } from '../../mcp-servers/mcp-host-list-folder'
import { mcpServerEntriesForLaunch } from '../../mcp-servers/mcp-host-list-launch'
import { companyToolStates } from '../pelago-company-tools/pelago-company-tool-state'
import { titleOfToolEntry } from '../pelago-company-tools/pelago-company-tool-title'
import { listedToolServers } from '../pelago-company-tools/pelago-company-tool-use'
import { readOrder } from './claims-order'
import type { WorkRecord } from './claims-record'
import { ADMITS, DENIED, has, simplified, withoutHarmless } from './claims-words'

export type ToolsAskedFor = { bot: Bot; order: string; report: string; since: number; work: WorkRecord }
/** Titles of the tools that the task names. */
export type ToolsNotThere = string[]

type Candidate = { names: readonly string[]; title: string; wasStarting: boolean; fails: boolean }

/** Lists the tools, looks how one is, or starts it. */
const LOOKS_AFTER_TOOLS = /\b(?:pelago|orca)(?:\.cmd|\.exe)?["']?\s+bot\s+(?:tools|mcp)\b/

const plain = (text: string): string => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-')

/** The part of the order that names it, unless it says not to use it. */
function isNamed(order: string, name: string): boolean {
  const wanted = name.trim().toLowerCase()
  if (wanted.length < 3) {
    return false
  }
  return order
    .split(/[\n\u3002\uff01!\uff1b;\uff0c,]/)
    .some((part) => {
      const at = part.toLowerCase().indexOf(wanted)
      const around = `${part[at - 1] ?? ''}|${part[at + wanted.length] ?? ''}`
      return at !== -1 && !/[a-z0-9]/i.test(around) && !has(DENIED, simplified(part))
    })
}

export function toolsLeftOut(
  { order, report, work }: Pick<ToolsAskedFor, 'order' | 'report' | 'work'>,
  candidates: readonly Candidate[]
): ToolsNotThere {
  // A text may speak of a tool as it speaks of anything else.
  if (readOrder(order).wantsWords || has(ADMITS, withoutHarmless(simplified(report)))) {
    return []
  }
  const used = new Set(work.servers.map(plain))
  // Reached another way, as by a command that names it: then nobody can say that it was left out. That its name stood in
  // an answer is no use of it: the list of tools names them all.
  const wasReached = (name: string): boolean =>
    work.given.some((text) => text.includes(name.toLowerCase()) && !LOOKS_AFTER_TOOLS.test(text))
  const left = candidates.filter(
    ({ names, wasStarting, fails }) => (wasStarting || fails) && !names.some((name) => used.has(plain(name)) || wasReached(name))
  )
  return left.filter(({ names }) => names.some((name) => isNamed(order, name))).map(({ title }) => title)
}

export async function toolsNotThere(input: ToolsAskedFor): Promise<ToolsNotThere> {
  const { bot, since } = input
  if (!ztcBotHostMcpEnabled(bot.hostMcpServers)) {
    return []
  }
  const folder = mcpHostListFolder()
  const [{ entries }, listed] = await Promise.all([
    mcpServerEntriesForLaunch(bot.agent, { botId: bot.id }, folder, undefined, bot.disabledHostMcpIds),
    listedToolServers(folder)
  ])
  const titles = new Map(listed.map((entry) => [entry.server.name, titleOfToolEntry(entry)]))
  const tools = entries.flatMap(({ id, server }) => (id ? [{ ref: { kind: 'tool_server' as const, id }, name: server.name }] : []))
  const states = companyToolStates()
  const reach = await states.reachOf(tools.map(({ ref }) => ref))
  return toolsLeftOut(
    input,
    tools.map(({ ref, name }, index) => {
      const title = titles.get(name) ?? name
      return {
        names: [name, title],
        title,
        wasStarting: states.wasStartingSince(ref, since),
        fails: reach[index]?.state === 'fails'
      }
    })
  )
}

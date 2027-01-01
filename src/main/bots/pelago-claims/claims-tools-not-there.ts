// Connected tools a task asked for that were still starting, or could not be reached, while it was done, and that the
// work did without. A tool that starts late is no fault of the employee; an answer without it may be made up.
import type { Bot } from '../../../shared/bot-types'
import { ztcBotHostMcpEnabled } from '../../../shared/ztc-bot-host-mcp-default'
import { mcpHostListFolder } from '../../mcp-servers/mcp-host-list-folder'
import { mcpServerEntriesForLaunch } from '../../mcp-servers/mcp-host-list-launch'
import { companyToolStates } from '../pelago-company-tools/pelago-company-tool-state'
import { titleOfToolEntry } from '../pelago-company-tools/pelago-company-tool-title'
import { listedToolServers } from '../pelago-company-tools/pelago-company-tool-use'
import { readOrder } from './claims-order'
import type { WorkRecord } from './claims-record'
import { ADMITS, DENIED, has, simplified, withoutHarmless, wordsOf } from './claims-words'

export type ToolsAskedFor = { bot: Bot; order: string; report: string; since: number; work: WorkRecord }
export type ToolsNotThere = {
  /** The task names them. */
  named: string[]
  /** The task says "with the tool" and these were still starting: one of them may be meant. */
  meant: string[]
}

type Candidate = { names: readonly string[]; title: string; wasStarting: boolean; fails: boolean }

const WITH_A_TOOL = wordsOf(
  ['用工具', '用连接的工具', '用接好的工具', '用公司的工具', '调用工具', '使用工具', '用那个工具', '用这个工具'],
  ['(?:use|using|with|call) (?:the|a|our|your|that|this) (?:connected |company )?tools?']
)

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
    return { named: [], meant: [] }
  }
  const used = new Set(work.servers.map(plain))
  const left = candidates.filter(
    ({ names, wasStarting, fails }) => (wasStarting || fails) && !names.some((name) => used.has(plain(name)))
  )
  const named = left.filter(({ names }) => names.some((name) => isNamed(order, name)))
  const meant = has(WITH_A_TOOL, simplified(order)) ? left.filter((tool) => tool.wasStarting && !named.includes(tool)) : []
  return { named: named.map(({ title }) => title), meant: meant.map(({ title }) => title) }
}

export async function toolsNotThere(input: ToolsAskedFor): Promise<ToolsNotThere> {
  const { bot, since } = input
  if (!ztcBotHostMcpEnabled(bot.hostMcpServers)) {
    return { named: [], meant: [] }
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

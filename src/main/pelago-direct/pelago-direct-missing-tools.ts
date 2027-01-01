// What an employee is told when it looks for a connected tool that is not there: the reason and what helps, so that it
// neither guesses nor tries the address itself. Looking for it by name is what makes Pelago try it again.
import { toolReachEnglish, toolReachNextStep } from '../../shared/ztc-bots/pelago-tool-reach'
import type { MissingTool } from '../bots/pelago-company-tools/pelago-tool-chat-notice'
import type { PelagoDirectCompactToolController } from './pelago-direct-compact-tools'
import { sanitizeMcpSingleLineLabel } from './pelago-direct-mcp-schema'

export type DirectMissingTools = {
  missing: () => Promise<MissingTool[]>
  want: (name: string, signal?: AbortSignal) => Promise<MissingTool | null>
}

type Context = {
  compactToolController?: PelagoDirectCompactToolController
  missingTools?: DirectMissingTools
  signal: AbortSignal
}

const label = (tool: Pick<MissingTool, 'name' | 'title'>): string =>
  sanitizeMcpSingleLineLabel(tool.title === tool.name ? tool.name : `${tool.title} (${tool.name})`, 100)

const sayWhy = (tool: MissingTool): string =>
  `"${label(tool)}" ${toolReachEnglish(tool.reach, { joinsTurn: true })}. ${toolReachNextStep(tool.reach, { isOwnerTold: tool.serverId !== null, joinsTurn: true })}`

const textsOf = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string') : []

const plain = (text: string): string => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')

/** The search names it: by its server's name, its title, or one of its tools. */
function isNamed({ name, title }: MissingTool, asked: readonly string[]): boolean {
  const own = [name, title].map(plain).filter((text) => text.length > 1)
  return asked.map(plain).some((text) => text.length > 2 && own.some((known) => text.includes(known) || known.includes(text)))
}

async function wanted(tools: readonly MissingTool[], ctx: Context): Promise<string[]> {
  const answers = await Promise.all(tools.map((tool) => ctx.missingTools!.want(tool.name, ctx.signal)))
  return answers.map((still, index) =>
    still ? sayWhy(still) : `"${label(tools[index]!)}" is there now; its tools are in your list from the next step on.`
  )
}

/** The answer of `enable_tools`: what was loaded, and for a tool that was named and is not there, why. */
export async function answerToolSearch(ctx: Context, args: Record<string, unknown>): Promise<string> {
  const found = ctx.compactToolController
    ? ctx.compactToolController.expand(args).text
    : 'All authorized tools are already active in full mode.'
  const missing = (await ctx.missingTools?.missing().catch(() => [])) ?? []
  if (missing.length === 0) {
    return found
  }
  const asked = [...textsOf(args.names), ...(typeof args.query === 'string' ? args.query.split(/[\s,]+/) : [])]
  const named = missing.filter((tool) => isNamed(tool, asked))
  if (named.length > 0) {
    return [found, ...(await wanted(named, ctx))].join('\n')
  }
  const listsOwn = textsOf(args.categories).some((category) => category.trim().toLowerCase() === 'mcp')
  return listsOwn
    ? [found, `Not there now: ${missing.map((tool) => `${label(tool)}: ${toolReachEnglish(tool.reach, { joinsTurn: true })}`).join(' | ')}. Name one to have it tried again.`].join('\n')
    : found
}

/** A call to a tool of a server that is not there; null for every other call. */
export async function answerMissingToolCall(ctx: Context, toolName: string): Promise<string | null> {
  if (!ctx.missingTools || !toolName.startsWith('mcp__')) {
    return null
  }
  const missing = await ctx.missingTools.missing().catch(() => [])
  const tool = missing.find(({ name }) => toolName.startsWith(`mcp__${name}__`))
  return tool ? (await wanted([tool], ctx))[0]! : null
}

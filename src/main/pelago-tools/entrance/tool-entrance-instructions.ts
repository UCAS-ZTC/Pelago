// The lines that tell an employee on another engine about the tool entrance: at the start of a chat, once in a chat
// that began before, and beside a message that names a tool.
import { SHARED_TOOL_CARD_BY_NAME } from '../../../shared/pelago-tools'
import {
  FIND_TOOLS,
  TOOL_ENTRANCE_ENGINES,
  TOOL_ENTRANCE_SERVER,
  TOOL_ENTRANCE_TOOLS,
  USE_TOOL
} from '../../../shared/ztc-bots/pelago-tool-entrance'
import { BOT_ORCA_CLI } from '../../bots/bot-cli-command'
import { readZtcSharedDefaults } from '../../bots/ztc-shared/ztc-shared-defaults-and-skills'
import { chatHasToolEntrance } from './tool-entrance-chats'

const HOW = `Your list on tool server \`${TOOL_ENTRANCE_SERVER}\` holds the everyday ones. Every other Pelago tool named to you is yours too: call it by name with \`${USE_TOOL}\`; \`${FIND_TOOLS}\` finds tools by what you want to do and shows what they take. Look there before you say that something cannot be done.`
const WAITING =
  'If a call answers that a request is waiting, do not resend it or try another way; the result arrives in this chat.'
const WITHOUT = `Only without tool server \`${TOOL_ENTRANCE_SERVER}\`, use the matching \`${BOT_ORCA_CLI}\` command.`

export async function toolEntranceSection(
  engine: string,
  sessionId?: string
): Promise<string | null> {
  if (!TOOL_ENTRANCE_ENGINES.has(engine) || chatHasToolEntrance(sessionId) === false) {
    return null
  }
  const isOn = await readZtcSharedDefaults().then(
    ({ toolEntranceEnabled }) => toolEntranceEnabled,
    () => false
  )
  return isOn ? ['### Pelago tools', `${HOW} ${WITHOUT} ${WAITING}`].join('\n') : null
}

/** For a chat whose engine keeps the instructions it began with. */
export const updatedToolInstructions = (): string =>
  `[Pelago: instructions updated. You now call Pelago's own tools directly instead of earlier \`${BOT_ORCA_CLI} bot\` commands. ${HOW} ${WITHOUT} ${WAITING}]`

/** For a chat that was told so and has started again without them. */
export const commandsAgainInstructions = (): string =>
  `[Pelago: instructions updated. Tool server \`${TOOL_ENTRANCE_SERVER}\` is not in this chat any more. Use the matching \`${BOT_ORCA_CLI} bot\` commands again; \`--help\` after a command shows what it takes.]`

const TOOL_NAMES = new Set<string>(TOOL_ENTRANCE_TOOLS)

/** Pelago's tools a text names, in the order of their cards. */
export function toolsNamedIn(text: string): string[] {
  const words = new Set(text.match(/\b[a-z0-9]+(?:_[a-z0-9]+)+\b/g) ?? [])
  return TOOL_ENTRANCE_TOOLS.filter((name) => words.has(name) && TOOL_NAMES.has(name))
}

const code = (name: string): string => `\`${name}\``

/** How this chat reaches the tools a message to it names. `beside`: those of its tools that are not in its list. */
export function toolWayNote(
  named: readonly string[],
  hasTools: boolean | undefined,
  beside: ReadonlySet<string>
): string | null {
  if (hasTools) {
    const hidden = named.filter((name) => beside.has(name))
    return hidden.length > 0
      ? `[Pelago: ${hidden.map(code).join(', ')} ${hidden.length > 1 ? 'are' : 'is'} not in your tool list: call ${hidden.length > 1 ? 'them' : 'it'} by name with ${code(USE_TOOL)}.]`
      : null
  }
  const commands = named.flatMap((name) => {
    const command = SHARED_TOOL_CARD_BY_NAME.get(name)?.command
    return command ? [`${code(name)} is ${code(`${BOT_ORCA_CLI} ${command}`)}`] : []
  })
  return commands.length > 0
    ? `[Pelago: ${hasTools === false ? 'you have no such tools in this chat; use the commands' : 'if you have no such tools, use the commands'}: ${commands.join(', ')}. ${code('--help')} after a command shows what it takes.]`
    : null
}

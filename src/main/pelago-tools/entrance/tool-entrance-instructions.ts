// The line that tells an employee on another engine about the tool entrance, while the company has it switched on.
import {
  TOOL_ENTRANCE_ENGINES,
  TOOL_ENTRANCE_SERVER,
  TOOL_ENTRANCE_TOOLS
} from '../../../shared/ztc-bots/pelago-tool-entrance'
import { readZtcSharedDefaults } from '../../bots/ztc-shared/ztc-shared-defaults-and-skills'

const NAMES = TOOL_ENTRANCE_TOOLS.map((tool) => `\`${tool}\``).join(', ')
const WAITING =
  'If a call answers that a request is waiting, do not resend it or try another way; the result arrives in this chat.'

export async function toolEntranceSection(engine: string): Promise<string | null> {
  if (!TOOL_ENTRANCE_ENGINES.has(engine)) {
    return null
  }
  const isOn = await readZtcSharedDefaults().then(
    ({ toolEntranceEnabled }) => toolEntranceEnabled,
    () => false
  )
  return isOn
    ? [
        '### Pelago tools',
        `Real tools on tool server \`${TOOL_ENTRANCE_SERVER}\` (per your role): ${NAMES}. Call them directly; if missing from your tool list, use the matching \`pelago\` command. ${WAITING}`
      ].join('\n')
    : null
}

/** For a chat whose engine keeps the instructions it began with. */
export const updatedToolInstructions = (): string =>
  `[Pelago: instructions updated. Real tools on tool server \`${TOOL_ENTRANCE_SERVER}\` (per your role): ${NAMES}. Call them directly instead of earlier \`pelago bot\` commands; if missing from your tool list, use the commands. ${WAITING}]`

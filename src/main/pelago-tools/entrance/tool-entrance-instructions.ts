// The line that tells an employee on another engine about the tool entrance, while the company has it switched on.
import {
  TOOL_ENTRANCE_ENGINES,
  TOOL_ENTRANCE_SERVER,
  TOOL_ENTRANCE_TOOLS
} from '../../../shared/ztc-bots/pelago-tool-entrance'
import { readZtcSharedDefaults } from '../../bots/ztc-shared/ztc-shared-defaults-and-skills'

const NAMES = TOOL_ENTRANCE_TOOLS.map((tool) => `\`${tool}\``).join(', ')
const WAITING =
  'When its answer says that a request waits, nothing failed: do not send it again and do not try another way. The result comes into this chat by itself.'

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
        '### Pelago tools you can call directly',
        `Some of Pelago's own tools are real tools of the tool server \`${TOOL_ENTRANCE_SERVER}\` in your tool list, as far as your role has them: ${NAMES}. Where one of them does the job, call it instead of the matching command named above; no quoting, no file for long text. If the server is not in your list, use the commands.`,
        WAITING
      ].join('\n')
    : null
}

/** For a chat whose engine keeps the instructions it began with. */
export const updatedToolInstructions = (): string =>
  [
    `[Pelago: your instructions were updated. Some of Pelago's own tools are now real tools of the tool server \`${TOOL_ENTRANCE_SERVER}\` in your tool list, as far as your role has them: ${NAMES}. Where one of them does the job, call it instead of the matching \`pelago bot\` command named in your earlier instructions. If that tool server is not in your list, use the commands. A note further up that tool namespaces were removed is out of date.`,
    `${WAITING}]`
  ].join(' ')

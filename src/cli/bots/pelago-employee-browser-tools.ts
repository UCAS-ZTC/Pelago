// CLI handlers for Pelago Direct's controlled built-in browser and `pelago://` reference resolver tools.
import { resolve } from 'node:path'
import { getBooleanFlag, getOptionalStringFlag } from '../arguments/flags'
import type { CommandHandler } from '../dispatch/dispatch'
import {
  flagText,
  flagWhole,
  invalidEmployeeToolArg,
  requiredFlagText,
  runEmployeeToolCli
} from './pelago-employee-tool-cli-helpers'

const SCROLL_DIRECTIONS = new Set(['down', 'up', 'top', 'bottom'])

export const PELAGO_EMPLOYEE_BROWSER_TOOL_HANDLERS: Record<string, CommandHandler> = {
  'bot browser open': async (context) => {
    const { flags } = context
    if (!flagText(flags, 'from')) {
      requiredFlagText(flags, 'url')
    }
    await runEmployeeToolCli(context, 'browser_open', {
      url: flagText(flags, 'url'),
      wait_ms: flagWhole(flags, 'wait-ms')
    })
  },
  'bot browser snapshot': async (context) => {
    await runEmployeeToolCli(context, 'browser_snapshot', {
      max_chars: flagWhole(context.flags, 'max-chars')
    })
  },
  'bot browser click': async (context) => {
    const { flags } = context
    await runEmployeeToolCli(context, 'browser_click', {
      ref: requiredFlagText(flags, 'ref'),
      wait_ms: flagWhole(flags, 'wait-ms')
    })
  },
  'bot browser type': async (context) => {
    const { flags } = context
    const rawValue = getOptionalStringFlag(flags, 'value')
    if (!flagText(flags, 'from') && rawValue === undefined) {
      throw invalidEmployeeToolArg('Required: --value or --from')
    }
    await runEmployeeToolCli(context, 'browser_type', {
      ref: requiredFlagText(flags, 'ref'),
      value: rawValue,
      submit: getBooleanFlag(flags, 'submit') ? true : undefined,
      clear_first: getBooleanFlag(flags, 'no-clear') ? false : undefined,
      wait_ms: flagWhole(flags, 'wait-ms')
    })
  },
  'bot browser scroll': async (context) => {
    const { flags } = context
    const rawDirection = flagText(flags, 'direction')?.toLowerCase()
    if (rawDirection !== undefined && !SCROLL_DIRECTIONS.has(rawDirection)) {
      throw invalidEmployeeToolArg('--direction must be down, up, top, or bottom.')
    }
    await runEmployeeToolCli(context, 'browser_scroll', {
      direction: rawDirection,
      pixels: flagWhole(flags, 'pixels'),
      ref: flagText(flags, 'ref'),
      wait_ms: flagWhole(flags, 'wait-ms')
    })
  },
  'bot browser screenshot': async (context) => {
    const { cwd, flags } = context
    const out = flagText(flags, 'out')
    await runEmployeeToolCli(context, 'browser_screenshot', {
      label: flagText(flags, 'label'),
      save_as: out ? resolve(cwd, out) : undefined
    })
  },
  'bot ref show': async (context) => {
    const { flags } = context
    await runEmployeeToolCli(context, 'resolve_reference', {
      uri: requiredFlagText(flags, 'uri'),
      full: getBooleanFlag(flags, 'full') ? true : undefined
    })
  }
}

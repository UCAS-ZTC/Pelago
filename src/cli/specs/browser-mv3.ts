// CLI command specs for Pelago Browser MV3 extension (`pelago browser ...`).
import type { CommandSpec } from '../discovery/command-spec'
import { CLI_GLOBAL_FLAGS as GLOBAL_FLAGS } from '../../shared/cli/cli-argument-boundary'

export const BROWSER_MV3_COMMAND_SPECS: CommandSpec[] = [
  {
    path: ['browser', 'status'],
    summary: 'Show Pelago Browser MV3 extension bridge connection, Pelago Tab Groups, and pairing status',
    usage: 'pelago browser status [--json]',
    allowedFlags: [...GLOBAL_FLAGS]
  },
  {
    path: ['browser', 'tabs'],
    summary: 'List browser tabs with Pelago Tab Group ownership and attachment state',
    usage: 'pelago browser tabs [--session <id>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'session']
  },
  {
    path: ['browser', 'open'],
    summary: 'Open a URL in a background tab inside a dedicated Pelago Tab Group without stealing focus',
    usage: 'pelago browser open --url <url> [--session <id>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'url', 'session']
  },
  {
    path: ['browser', 'snapshot'],
    summary: 'Capture an accessibility snapshot with element refs from the Pelago Browser tab',
    usage:
      'pelago browser snapshot [--tab <id>] [--interactive] [--ref <ref>] [--max-chars <n>] [--session <id>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'tab', 'interactive', 'ref', 'max-chars', 'session'],
    booleanFlags: ['interactive']
  },
  {
    path: ['browser', 'click'],
    summary: 'Click an element ref in the Pelago Browser tab (pauses on CAPTCHA/payment/sensitive gates)',
    usage:
      'pelago browser click --ref <ref> [--tab <id>] [--double] [--button <left|right|middle>] [--session <id>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'ref', 'tab', 'double', 'button', 'session'],
    booleanFlags: ['double']
  },
  {
    path: ['browser', 'type'],
    summary: 'Type text (with CJK IME support) into an element ref (pauses on password/OTP/sensitive gates)',
    usage:
      'pelago browser type --ref <ref> --text <text> [--tab <id>] [--clear] [--submit] [--session <id>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'ref', 'text', 'tab', 'clear', 'submit', 'session'],
    booleanFlags: ['clear', 'submit']
  },
  {
    path: ['browser', 'scroll'],
    summary: 'Scroll the Pelago Browser tab (down/up/top/bottom) or scroll an element ref into view',
    usage:
      'pelago browser scroll [--direction <down|up|top|bottom>] [--pixels <n>] [--ref <ref>] [--tab <id>] [--session <id>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'direction', 'pixels', 'ref', 'tab', 'session']
  },
  {
    path: ['browser', 'screenshot'],
    summary: 'Capture a background-safe screenshot of a Pelago Browser tab without stealing focus',
    usage:
      'pelago browser screenshot [--tab <id>] [--format <png|jpeg>] [--full-page] [--ref <ref>] [--out <path>] [--session <id>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'tab', 'format', 'full-page', 'ref', 'out', 'session'],
    booleanFlags: ['full-page']
  },
  {
    path: ['browser', 'stop'],
    summary: 'Immediately halt Pelago Browser automation and detach debuggers (USER_STOPPED)',
    usage: 'pelago browser stop [--tab <id>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'tab']
  }
]

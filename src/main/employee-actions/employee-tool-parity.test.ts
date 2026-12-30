import { expect, it } from 'vitest'
import { PELAGO_EMPLOYEE_TOOL_HANDLERS } from '../../cli/bots/pelago-employee-tools'
import { COMMAND_SPECS } from '../../cli/specs'
import { PELAGO_EMPLOYEE_TOOL_COMMAND_SPECS } from '../../cli/specs/pelago-employee-tools'
import { PELAGO_EMPLOYEE_TOOLS } from '../../shared/ztc-bots/pelago-employee-tool-contract'
import { botRulesBlock } from '../bots/bot-preamble'
import { PELAGO_DIRECT_BROWSER_TOOLS } from '../pelago-direct/pelago-direct-browser-tool-defs'
import { PELAGO_DIRECT_COLLAB_TOOLS } from '../pelago-direct/pelago-direct-collab-tool-defs'
import { isEmployeeToolCommand } from '../pelago-direct/pelago-direct-engine-commands'
import { PELAGO_DIRECT_TOOLS } from '../pelago-direct/pelago-direct-tool-definitions'
import { defaultDirectToolRegistry } from '../pelago-direct/pelago-direct-tool-registry'
import { PELAGO_DIRECT_VAULT_TOOLS } from '../pelago-direct/pelago-direct-vault-tool-defs'
import { PELAGO_DIRECT_WEB_TOOLS } from '../pelago-direct/pelago-direct-web-tool-defs'
import { TOOL_COUNTERPARTS } from './employee-tool-parity'

const NATIVE_TOOLS = new Set([
  ...[
    PELAGO_DIRECT_TOOLS,
    PELAGO_DIRECT_WEB_TOOLS,
    PELAGO_DIRECT_BROWSER_TOOLS,
    PELAGO_DIRECT_VAULT_TOOLS,
    PELAGO_DIRECT_COLLAB_TOOLS
  ].flatMap((tools) => tools.map(({ name }) => name)),
  ...defaultDirectToolRegistry.list().map(({ name }) => name)
])
const COMMANDS = new Set(COMMAND_SPECS.map(({ path }) => path.join(' ')))

it('says for every built-in tool of Pelago Direct what the other engines have', () => {
  expect(NATIVE_TOOLS.size).toBeGreaterThan(45)
  expect([...NATIVE_TOOLS].filter((name) => !Object.hasOwn(TOOL_COUNTERPARTS, name))).toEqual([])
  expect(Object.keys(TOOL_COUNTERPARTS).filter((name) => !NATIVE_TOOLS.has(name))).toEqual([])
})

it('names only commands the CLI has, and a reason where there is nothing', () => {
  for (const [tool, counterpart] of Object.entries(TOOL_COUNTERPARTS)) {
    if (counterpart.by === 'command') {
      expect(COMMANDS.has(counterpart.command), `${tool}: ${counterpart.command}`).toBe(true)
    }
    if (counterpart.by === 'none') {
      expect(counterpart.why.length, tool).toBeGreaterThan(20)
    }
  }
  for (const { name } of PELAGO_DIRECT_BROWSER_TOOLS) {
    const counterpart = TOOL_COUNTERPARTS[name]
    expect(counterpart, name).toMatchObject({ by: 'command', command: expect.stringMatching(/^bot browser /) })
  }
  expect(TOOL_COUNTERPARTS.resolve_reference).toEqual({ by: 'command', command: 'bot ref show' })
  expect(TOOL_COUNTERPARTS.read_file).toMatchObject({ by: 'command', command: 'bot doc read' })
})

it('lets every tool command through the permission rules, with all its flags and handlers', () => {
  expect(PELAGO_EMPLOYEE_TOOL_COMMAND_SPECS.length).toBeGreaterThan(15)
  for (const { path, allowedFlags, booleanFlags = [] } of PELAGO_EMPLOYEE_TOOL_COMMAND_SPECS) {
    const commandKey = path.join(' ')
    expect(Object.hasOwn(PELAGO_EMPLOYEE_TOOL_HANDLERS, commandKey), commandKey).toBe(true)
    const own = allowedFlags.filter((flag) => !['help', 'json', 'pairing-code', 'environment'].includes(flag))
    const line = [
      'pelago',
      ...path,
      ...own.flatMap((flag) => (booleanFlags.includes(flag) ? [`--${flag}`] : [`--${flag}`, 'x1']))
    ].join(' ')
    expect(isEmployeeToolCommand(line), line).toBe(true)
    expect(isEmployeeToolCommand(`${line}; rm a`), line).toBe(false)
  }
  expect(PELAGO_EMPLOYEE_TOOLS.every((tool) => Object.hasOwn(TOOL_COUNTERPARTS, tool))).toBe(true)
})

it('tells the other engines about them, and Pelago Direct not', () => {
  for (const agent of ['antigravity', 'codex'] as const) {
    const rules = botRulesBlock(agent, false, 'chief')
    for (const words of [
      'bot doc read',
      'bot doc write',
      'bot doc edit',
      'bot doc check',
      'bot doc undo',
      'bot web read',
      'bot browser open',
      'bot browser scroll',
      'bot browser screenshot',
      'bot vault request',
      'bot a2a delegate',
      'bot ref show',
      'bot im send-file',
      'bot approval decide'
    ]) {
      expect(rules, `${agent}: ${words}`).toContain(words)
    }
  }
  const directRules = botRulesBlock('pelago-direct', false, 'chief')
  expect(directRules).not.toContain('bot doc read')
  expect(directRules).not.toContain('bot doc write')
  expect(directRules).not.toContain('bot doc edit')
  expect(directRules).not.toContain('bot doc undo')
  expect(directRules).not.toContain('bot browser open')
})

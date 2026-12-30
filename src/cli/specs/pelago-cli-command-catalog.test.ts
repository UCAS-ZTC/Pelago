// Every command in `src/cli/specs` must be explicitly classified in `pelago-cli-command-catalog.ts`.
import { describe, expect, it } from 'vitest'
import { READ_COMMANDS } from '../../main/bots/bot-look-around-read-commands'
import {
  PELAGO_CLI_COMMAND_ALIASES,
  PELAGO_CLI_COMMAND_GROUPS,
  PELAGO_CLI_COMMAND_TIERS,
  resolvePelagoCliCommand
} from '../../main/pelago-direct/pelago-cli-command-catalog'
import { COMMAND_SPECS } from './index'

describe('Pelago CLI command classification catalog', () => {
  it('classifies every command in src/cli/specs with zero missing or stale entries', () => {
    const specKeys = COMMAND_SPECS.map((spec) => spec.path.join(' '))
    const uniqueSpecs = new Set(specKeys)
    const classified = new Set(Object.keys(PELAGO_CLI_COMMAND_TIERS))

    const unclassified = [...uniqueSpecs].filter((key) => !classified.has(key))
    const stale = [...classified].filter((key) => !uniqueSpecs.has(key))

    expect(unclassified, `Unclassified CLI specs: ${unclassified.join(', ')}`).toEqual([])
    expect(stale, `Stale catalog entries not in COMMAND_SPECS: ${stale.join(', ')}`).toEqual([])
  })

  it('tracks every alias declared in src/cli/specs and maps it to its canonical command', () => {
    const expectedAliases: Record<string, string> = {}
    for (const spec of COMMAND_SPECS) {
      const canonical = spec.path.join(' ')
      for (const alias of spec.aliases ?? []) {
        expectedAliases[alias.join(' ')] = canonical
      }
    }
    expect(PELAGO_CLI_COMMAND_ALIASES).toEqual(expectedAliases)
  })

  it('keeps look-around read commands aligned with view/routine tiers', () => {
    for (const parts of READ_COMMANDS.orca ?? []) {
      const key = parts.join(' ')
      const tier = PELAGO_CLI_COMMAND_TIERS[key]
      expect(
        tier === 'view' || (key === 'bot suggest' && tier === 'routine'),
        `READ_COMMANDS entry "${key}" had unexpected tier "${String(tier)}"`
      ).toBe(true)
    }
  })

  it('resolves command groups, read probes, aliases, and mutating flag downgrades safely', () => {
    expect(PELAGO_CLI_COMMAND_GROUPS.has('bot model')).toBe(true)
    expect(resolvePelagoCliCommand(['bot', 'model'])).toEqual({
      kind: 'group-help',
      key: 'bot model'
    })
    expect(resolvePelagoCliCommand(['bot', 'look-around', 'status'])).toEqual({
      kind: 'unknown-read-probe',
      key: 'bot look-around status'
    })
    expect(resolvePelagoCliCommand(['automations', 'delete', '7'])).toMatchObject({
      kind: 'command',
      key: 'automations remove',
      tier: 'host'
    })
    expect(
      resolvePelagoCliCommand(['event', 'rules', 'upsert', '--file', 'rule.json'])
    ).toMatchObject({
      kind: 'command',
      key: 'event rules upsert',
      tier: 'owner'
    })
    expect(
      resolvePelagoCliCommand([
        'automations',
        'create',
        '--name',
        'x',
        '--trigger',
        'daily',
        '--precheck',
        'node x.js'
      ])
    ).toMatchObject({
      kind: 'command',
      key: 'automations create',
      tier: 'owner'
    })
    expect(resolvePelagoCliCommand(['bot', 'tools', '--bot', 'ada', 'rm', 'x'])).toMatchObject({
      kind: 'command',
      key: 'bot tools',
      tier: 'owner'
    })
    expect(resolvePelagoCliCommand(['bot', 'chats', '--bot', 'ada', 'open', 'c1'])).toMatchObject({
      kind: 'command',
      key: 'bot chats',
      tier: 'owner'
    })
    expect(
      resolvePelagoCliCommand(['orchestration', 'send', '--to', 'bot:a', '--on', 'srv', '--subject', 'x'])
    ).toMatchObject({
      kind: 'command',
      key: 'orchestration send',
      tier: 'owner'
    })
    expect(resolvePelagoCliCommand(['bot', 'list', '--environment', 'remote'])).toBeNull()
    expect(resolvePelagoCliCommand(['claude-teams', '--help'])).toBeNull()
  })
})

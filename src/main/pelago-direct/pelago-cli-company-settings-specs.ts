// Strict single-command allowlist specs for host-governed company-settings CLI commands.
// Every command here hits an RPC enforced by `authorizePelagoGovernance` (Chief direct on clean owner turns,
// single matter proposal when unattended/after external reads, direct refusal for non-Chief employees).
import type { GovernedFlagSpec } from './pelago-direct-worker-command'

const spec = (values: string, switches = ''): GovernedFlagSpec => ({
  valueFlags: new Set(values.split(' ').filter(Boolean).map((name) => `--${name}`)),
  boolFlags: new Set(`json ${switches}`.trim().split(' ').map((name) => `--${name}`))
})

export type CompanySettingsHostSpec = {
  key: string
  flags: GovernedFlagSpec
  positional?: 'topic-name'
}

// Excludes `--offer`, `--on`, `--template`, `--worktree` (those remain owner-tier offer/remote flows).
export const BOT_COMPANY_SETTINGS_TWO_WORD_SPECS: ReadonlyMap<string, CompanySettingsHostSpec> =
  new Map([
    [
      'create',
      {
        key: 'bot create',
        flags: spec('name purpose agent watches does reports dept role title reason', 'skip-first-run')
      }
    ]
  ])

export const BOT_COMPANY_SETTINGS_THREE_WORD_SPECS: ReadonlyMap<string, CompanySettingsHostSpec> =
  new Map([
    [
      'org assign',
      {
        key: 'bot org assign',
        flags: spec('bot role manager title level dept department reason')
      }
    ],
    [
      'dept create',
      {
        key: 'bot dept create',
        flags: spec('name id kind kind-label parent head members charter auto-sync reason')
      }
    ],
    [
      'dept update',
      {
        key: 'bot dept update',
        flags: spec('dept name kind kind-label parent head charter auto-sync reason')
      }
    ],
    [
      'dept delete',
      {
        key: 'bot dept delete',
        flags: spec('dept reason', 'delete-channel')
      }
    ],
    [
      'dept assign',
      {
        key: 'bot dept assign',
        flags: spec('dept bots follow-line reason')
      }
    ],
    [
      'dept sync-channel',
      {
        key: 'bot dept sync-channel',
        flags: spec('dept')
      }
    ],
    [
      'dept memory-forget',
      {
        key: 'bot dept memory-forget',
        flags: spec('dept fact reason')
      }
    ],
    [
      'shared-soul set',
      {
        key: 'bot shared-soul set',
        flags: spec('text text-file append reason', 'dry-run')
      }
    ],
    [
      'shared-defaults set',
      {
        key: 'bot shared-defaults set',
        flags: spec(
          'agent permission-mode inherit-soul inherit-memory inherit-skills team-roster host-mcp google web-access link-all-projects delegation-timeout chief-group-triage digest-mode daily-digest daily-digest-time weekly-digest weekly-digest-day weekly-digest-time web-allow web-block combat-memory combat-memory-daytime terms skill-projects reason',
          'dry-run'
        )
      }
    ],
    [
      // The host reads the source itself, only from places this employee may read, so no path is checked here.
      'shared-skills add',
      {
        key: 'bot shared-skills add',
        flags: spec('source name reason', 'replace dry-run')
      }
    ],
    [
      'shared-skills remove',
      {
        key: 'bot shared-skills remove',
        flags: spec('name reason', 'dry-run'),
        positional: 'topic-name'
      }
    ],
    [
      'shared-memory topic-delete',
      {
        key: 'bot shared-memory topic-delete',
        flags: spec('name reason'),
        positional: 'topic-name'
      }
    ]
  ])

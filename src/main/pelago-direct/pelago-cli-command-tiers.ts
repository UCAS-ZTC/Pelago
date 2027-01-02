// Single classification table for every Pelago CLI command in `src/cli/specs`:
// - `view`: read-only inspection (never asks the owner; on Codex/Antigravity may pipe to pure filters).
// - `routine`: an employee's own everyday work (items, docs in own folders, messaging colleagues, reporting, web).
// - `host`: host-governed commands whose RPC enforces employee authority directly (pass / matter-specific
//   approval sheet / plain refusal). Passes the shell gate in balanced mode across all three engines.
// - `owner`: hiring/firing/editing people, company rules/shared settings, tools/secrets, approvals,
//   outbound actions, publishing, spending, installs, terminal/desktop/Chrome/emulator control, and anything uncertain.

import { mergeOrderedRecord } from '../../shared/pelago-tools'
import { cardCliCommandTierEntries } from '../pelago-tools'

export type PelagoCliCommandTier = 'view' | 'routine' | 'host' | 'owner'

const handwrittenTiers: Record<string, PelagoCliCommandTier> = {}

function put(tier: PelagoCliCommandTier, prefix: string, leaves: string): void {
  const base = prefix ? `${prefix} ` : ''
  for (const leaf of leaves.trim().split(/\s+/).filter(Boolean)) {
    const key = leaf === '.' ? prefix : `${base}${leaf}`
    if (Object.hasOwn(handwrittenTiers, key)) {
      throw new Error(`Duplicate Pelago CLI command classification: ${key}`)
    }
    handwrittenTiers[key] = tier
  }
}

// Tier 1: view-only commands.
put('view', '', 'status agent-context ports')
// What Pelago and this computer are doing right now. They show no key, no page and nobody's messages.
put('view', 'diagnostics', 'memory')
put('view', 'terminal-daemon', 'status')
put('view', 'serve service', 'status')
put('view', 'environment', 'list')
put('view', 'workspace cleanup', 'preview report')
put('view', 'host', 'list')
put('view', 'project', 'list setups')
put('view', 'repo', 'show search-refs')
put('view', 'worktree', 'list show ps current')
put('view', 'reference', 'list find')
put('view', 'skills', 'list get installed')
put('view', 'plugin', 'list')
put('view', 'mcp', 'list')
put('view', 'agent', 'installed models')
put('view', 'google', 'status')
put('view', 'webhooks', 'list show check')
put('view', 'automations', 'list show runs trigger-options')
put('view', 'event', 'log trace')
put('view', 'event rules', 'list')
put('view', 'event webhook', 'status')
put('view', 'bot', 'list chats connectors tools')
put('view', 'bot work', 'list')
put('view', 'bot org', 'tree')
put('view', 'bot dept', 'list memory-get memory-search')
put('view', 'bot item', 'list show')
put('view', 'bot card', 'list show')
put('view', 'bot artifact', 'list')
put('view', 'bot shared-memory', 'list topic-read history')
put('view', 'bot shared-soul', 'get')
put('view', 'bot shared-defaults', 'get')
put('view', 'bot shared-skills', 'list show')
put('view', 'bot model', 'catalog')
put('view', 'bot pipeline', 'show runs tools')
put('view', 'orchestration', 'worker-list worker-read inbox task-list run-current run-list run-show request-show dispatch-show gate-list')
put('view', 'slack', 'find read check')
put('view', 'linear', 'issue search list list-issues')
put('view', 'linear project', 'list')
put('view', 'linear team', 'list members states labels')

// Tier 2: employee's own everyday actions (host RBAC and policies still enforce who may do what).
put('routine', 'bot', 'suggest skill-write')
put('routine', 'bot item', 'add set comment done cancel')
put('routine', 'bot card', 'patch')
put('routine', 'bot artifact', 'extract')
put('routine', 'bot shared-memory', 'topic-write')
put('routine', 'bot dept', 'memory-add memory-set')
put('routine', 'bot pipeline', 'upsert confirm try discard pause resume cancel')
put('routine', 'bot delegation', 'reject cancel')
put('routine', 'orchestration', 'task-update check')

// Tier 3: host-governed employee commands (the host RPC enforces self-ownership, org scope, or matter approval).
put('host', 'automations', 'remove run cancel-run')
put('host', 'bot', 'configure create return')
put('host', 'bot memory', 'forget')
put('host', 'bot org', 'assign')
put('host', 'bot dept', 'create update delete assign sync-channel memory-forget')
put('host', 'bot shared-soul', 'set')
put('host', 'bot shared-defaults', 'set')
put('host', 'bot shared-skills', 'add remove')
put('host', 'bot shared-memory', 'forget undo topic-delete')
put('host', 'bot model', 'run switch')
put('host', 'bot artifact', 'remove')
put('host', 'bot card', 'remove')
// Only as it stands: one name, for the employee itself. Finishing a sign-in stays the owner's.
put('host', 'bot tools', 'connect')
put('host', 'bot pipeline', 'remove schedule')
put('host', 'event', 'emit')
put('host', 'event rules', 'upsert toggle remove')

// Tier 4: owner-governed, destructive, outbound, spending, installing, screen/other-agent, or uncertain commands.
put('owner', '', 'open claude-teams open-url search')
put('owner', 'account', 'add list select rm')
put('owner', 'agent', 'list show read send wait launch')
put('owner', 'agent hooks', 'prepare-codex status off on')
put('owner', 'artifacts', 'share update unshare list delete')
put('owner', 'auth', 'login status logout')
put('owner', 'automations', 'watch-pr')
put('owner', 'bot', 'new-chat reply')
put('owner', 'bot chats', 'open')
put('owner', 'bot work', 'forget')
put('owner', 'bot look-around', 'set')
put('owner', 'bot tools', 'add rm host-mcp')
put('owner', 'bot import', 'sources read plan done')
put('owner', 'bot item', 'link')
put('owner', 'bot composio', 'setup events')
put('owner', 'bot google-setup', 'show start step need-user set answer done fail')
put('owner', 'bot pipeline', 'compare eval-apply')
put('owner', 'browser', 'status tabs open snapshot click type scroll screenshot stop')
put('owner', 'browser identity', 'get set')
put('owner', '', 'snapshot screenshot click fill type select scroll goto back reload eval wait check uncheck focus clear select-all keypress pdf full-screenshot hover drag upload exec')
put('owner', '', 'viewport geolocation console network dblclick forward scrollintoview get is inserttext find download highlight')
put('owner', 'extension', 'list reload')
put('owner', 'cookie', 'get set delete')
put('owner', 'intercept', 'enable disable list')
put('owner', 'capture', 'start stop')
put('owner', 'set', 'device offline headers credentials media')
put('owner', 'clipboard', 'read write')
put('owner', 'dialog', 'accept dismiss')
put('owner', 'storage local', 'get set clear')
put('owner', 'storage session', 'get set clear')
put('owner', 'tab', 'list show annotations current switch create close')
put('owner', 'tab profile', 'list create delete set show use-default clone')
put('owner', 'mouse', 'click move down up wheel')
put('owner', 'chat', 'rename')
put('owner', 'computer', 'capabilities list-apps permissions launch-app list-windows get-app-state wait click perform-secondary-action scroll drag type-text press-key hotkey paste-text set-value')
put('owner', 'emulator', 'list devices attach tap type gesture button rotate exec kill shutdown install launch permissions ax logcat')
put('owner', 'environment', 'add show rm status update rollback recover stop forget cancel-stop')
put('owner', 'host', 'name rm')
put('owner', 'file', 'open diff open-changed')
put('owner', 'drive', 'search list read upload mkdir move share')
put('owner', 'docs', 'read create append replace comment')
put('owner', 'sheets', 'create read write append upsert')
put('owner', 'gmail', 'search read draft send archive label mark-read')
put('owner', 'calendar', 'list get create update delete respond suggest-time')
put('owner', 'contacts', 'find')
put('owner', 'google', 'connect disconnect default bot')
put('owner', 'google client', 'import export')
put('owner', 'jira', 'connection issue list search create')
put('owner', 'jira project', 'list types fields')
put('owner', 'jira comment', 'list add')
put('owner', 'jira status', 'list set')
put('owner', 'jira assignee', 'list set clear')
put('owner', 'jira priority', 'list set clear')
put('owner', 'jira label', 'set add rm')
put('owner', 'linear', 'save-issue connect attach create')
put('owner', 'linear relation', 'add remove')
put('owner', 'linear status', 'set')
put('owner', 'linear assignee', 'set clear')
put('owner', 'linear priority', 'set clear')
put('owner', 'linear estimate', 'set clear')
put('owner', 'linear due-date', 'set clear')
put('owner', 'linear label', 'add remove set')
put('owner', 'linear comment', 'add edit delete')
put('owner', 'mcp', 'connect exec env')
put('owner', 'orchestration', 'run-create run-use task-create dispatch ask coordinator-start coordinator-stop reset')
put('owner', 'orchestration', 'worker-stop approve deny worker-abandon worker-release worker-keep-open worker-retain')
put('owner', 'orchestration', 'gate-create gate-resolve')
put('owner', 'pair', '. devices revoke')
put('owner', 'plugin', 'install update uninstall open shot create types test check validate inspect release-entry logs enable disable restart')
put('owner', 'plugin catalog', 'list add rm')
put('owner', 'plugin system', 'on off')
put('owner', 'plugin dev', 'hook request watch load reload inspect emit unload')
put('owner', 'profile state', 'exports rollback')
put('owner', 'project', 'setup-existing-folder setup-clone setup-create setup-update setup-delete')
put('owner', 'reference', 'add remove')
put('owner', 'repo', 'add set hide unhide set-base-ref')
put('owner', 'serve', '. reset-identity')
put('owner', 'serve restore', 'resume')
put('owner', 'serve service', 'install uninstall')
put('owner', 'skills', 'share install update')
put('owner', 'slack', 'post attach react pin canvas list scheduled edit delete')
put('owner', 'speech openai-key', 'status set clear')
put('owner', 'terminal', 'list show read wait stop create switch rename split close send set-pane-title')
put('owner', 'terminal-daemon', 'restart')
put('owner', 'vm env', 'doctor')
put('owner', 'vm recipe', 'doctor')
put('owner', 'webhooks', 'calls')
put('owner', 'workspace cleanup', 'run')
put('owner', 'worktree', 'activate rm create set')
put('owner', 'event', 'replay')
put('owner', 'event webhook', 'enable disable')

export const HANDWRITTEN_CLI_COMMAND_TIERS: Readonly<Record<string, PelagoCliCommandTier>> =
  handwrittenTiers

export const PELAGO_CLI_COMMAND_TIERS: Readonly<Record<string, PelagoCliCommandTier>> =
  mergeOrderedRecord({
    tableName: 'PELAGO_CLI_COMMAND_TIERS',
    generated: cardCliCommandTierEntries(),
    handwritten: Object.entries(HANDWRITTEN_CLI_COMMAND_TIERS),
    allowSharedGeneratedKeys: true,
    insertBefore: {
      'repo list': 'repo show',
      'bot overview': 'bot chats',
      'bot checkup': 'bot chats',
      'bot runs': 'bot chats',
      'bot inspect': 'bot work list',
      'bot governance matrix': 'bot dept list',
      'bot delegation list': 'bot item list',
      'bot artifact show': 'bot shared-memory list',
      'bot shared-memory search': 'bot shared-memory topic-read',
      'bot model runs': 'bot pipeline show',
      'bot pipeline list': 'bot pipeline show',
      'bot pipeline status': 'bot pipeline tools',
      'bot vault list': 'bot doc read',
      'bot a2a list': 'bot doc read',
      'bot doc read': 'orchestration worker-show',
      'bot doc check': 'orchestration worker-show',
      'bot ref show': 'bot browser snapshot',
      'bot browser snapshot': 'orchestration worker-show',
      'orchestration worker-show': 'orchestration worker-list',
      'bot report': 'bot dispatch',
      'bot escalate': 'bot dispatch',
      'bot dispatch': 'bot suggest',
      'bot memory-write': 'bot skill-write',
      'bot card upsert': 'bot card patch',
      'bot artifact verify': 'bot shared-memory topic-write',
      'bot shared-memory add': 'bot shared-memory topic-write',
      'bot pipeline create': 'bot pipeline confirm',
      'bot pipeline run': 'bot pipeline pause',
      'bot approval decide': 'bot model stop',
      'bot approval request': 'bot model stop',
      'bot model stop': 'bot delegation accept',
      'bot delegation accept': 'bot delegation reject',
      'bot delegation ask': 'bot doc write',
      'bot delegation answer': 'bot doc write',
      'bot delegation progress': 'bot doc write',
      'bot doc write': 'orchestration send',
      'bot doc edit': 'orchestration send',
      'bot doc undo': 'orchestration send',
      'bot web search': 'orchestration send',
      'bot web read': 'orchestration send',
      'bot browser open': 'orchestration send',
      'bot browser scroll': 'orchestration send',
      'bot browser screenshot': 'orchestration send',
      'orchestration send': 'orchestration task-update',
      'orchestration reply': 'orchestration task-update',
      'orchestration worker-start': 'orchestration check',
      'automations create': 'automations remove',
      'automations edit': 'automations remove',
      'automations trial-accept': 'bot configure',
      'bot run-result': 'bot memory forget',
      'bot emergency-stop': 'bot memory forget',
      'bot im send-file': 'bot vault request',
      'bot vault request': 'bot company-tool add',
      'bot company-tool add': 'bot server run',
      'bot server run': 'bot server copy',
      'bot server copy': 'bot email draft',
      'bot email draft': 'bot a2a delegate',
      'bot a2a delegate': 'bot browser click',
      'bot browser click': 'event emit',
      'bot browser type': 'event emit'
    }
  })

/** Every alias declared in `src/cli/specs`, mapped to its canonical command key. */
export const PELAGO_CLI_COMMAND_ALIASES: Readonly<Record<string, string>> = {
  'account remove': 'account rm',
  'artifacts rm': 'artifacts delete',
  'automations delete': 'automations remove',
  'browser identity show': 'browser identity get',
  'worktree remove': 'worktree rm',
  'worktree delete': 'worktree rm',
  'terminal focus': 'terminal switch',
  'calendar show': 'calendar get',
  'calendar rm': 'calendar delete',
  'linear relation rm': 'linear relation remove',
  'linear comment rm': 'linear comment delete',
  'orchestration run': 'orchestration coordinator-start',
  'orchestration run-stop': 'orchestration coordinator-stop',
  'bot artifact rm': 'bot artifact remove',
  'bot pipeline rm': 'bot pipeline remove',
  'pipeline list': 'bot pipeline list',
  'pipeline show': 'bot pipeline show',
  'plugin catalog remove': 'plugin catalog rm',
  'reference rm': 'reference remove',
  'skills show': 'skills get',
  'slack rm': 'slack delete'
}

function buildCommandGroups(): Set<string> {
  const groups = new Set<string>()
  const allKeys = [
    ...Object.keys(PELAGO_CLI_COMMAND_TIERS),
    ...Object.keys(PELAGO_CLI_COMMAND_ALIASES)
  ]
  for (const key of allKeys) {
    const parts = key.split(' ')
    for (let len = 1; len < parts.length; len += 1) {
      const prefix = parts.slice(0, len).join(' ')
      if (
        !Object.hasOwn(PELAGO_CLI_COMMAND_TIERS, prefix) &&
        !Object.hasOwn(PELAGO_CLI_COMMAND_ALIASES, prefix)
      ) {
        groups.add(prefix)
      }
    }
  }
  return groups
}

/** Pure non-leaf command groups (`pelago bot model`, `pelago bot look-around`, ...), which only print help. */
export const PELAGO_CLI_COMMAND_GROUPS: ReadonlySet<string> = buildCommandGroups()

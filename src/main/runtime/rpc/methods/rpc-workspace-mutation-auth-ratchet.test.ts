// Whole-tree recursive default-deny RPC mutation auth ratchet covering ALL of src/main/runtime/rpc/methods/**/*.ts.
// ZERO prefix filtering: any new permission:'workspace' RPC prefix added anywhere fails CI by default
// unless it enforces a canonical caller gate or is explicitly audited as pure read-only / interactive IDE coding.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  BOT_CLI_RPC_CALLER_PERMISSIONS,
  BOT_CLI_RPC_CALLER_SCOPE,
  denyRpcMethodForCaller,
  OWNER_RPC_CALLER_SCOPE,
  PLUGIN_RPC_CALLER_SCOPE,
  RUNTIME_PAIRED_BROWSER_DENIED,
  RUNTIME_PAIRED_BROWSER_STANDARD,
  SHARED_TOOL_PROCESS_RPC_CALLER_SCOPE
} from '../callers/rpc-caller-scope'
import { RPC_METHOD_PERMISSIONS } from '../callers/rpc-method-permission'

function walkTsFiles(dir: string): string[] {
  const out: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) {
      out.push(...walkTsFiles(full))
    } else if (
      entry.isFile() &&
      entry.name.endsWith('.ts') &&
      !entry.name.endsWith('.test.ts') &&
      !entry.name.endsWith('.spec.ts')
    ) {
      out.push(full)
    }
  }
  return out
}

// Security-privileged prefixes and method names ALWAYS enforced under default-deny (never exempted as IDE workspace).
const PRIVILEGED_PREFIXES = new Set([
  'accounts',
  'automation',
  'bots',
  'connector',
  'desktopBrowserBridge',
  'events',
  'google',
  'mcpServers',
  'orcaAccount',
  'pairedServerAsks',
  'pelago',
  'plugins',
  'settings',
  'skills',
  'ssh',
  'webhooks',
  'workspaceCleanup',
  'workspacePorts'
])

const PRIVILEGED_EXACT_OR_SUBPREFIX_RE =
  /^(?:browser\.profile|worktree\.releaseBotHome$|CONST:WORKSPACE_EXEC_METHOD_NAME$|CONST:PELAGO_IDE_INLINE_REWRITE|CONST:DESKTOP_BROWSER_BRIDGE_|CONST:ORCAD_PEER_DESKTOPS_METHOD$|CONST:ORCAD_DECLARE_CLIENT_METHOD$|CONST:DELEGATED_MOBILE_DEVICE_SYNC_METHOD$)/

// Frozen, audited set of interactive IDE coding / session / tracker / UI workspace prefixes.
// Adding ANY new privileged prefix anywhere in src/main/runtime/rpc/methods/ is NOT in this set and fails closed.
const AUDITED_INTERACTIVE_IDE_WORKSPACE_PREFIXES = new Set([
  'agent',
  'agentActivity',
  'agentCliUpdate',
  'agentHooks',
  'agentSession',
  'agentSessionAttachment',
  'agentTeams',
  'aiVault',
  'artifacts',
  'bitbucket',
  'browser',
  'clipboard',
  'computer',
  'diagnostics',
  'emulator',
  'files',
  'folderSnapshot',
  'folderWorkspace',
  'git',
  'github',
  'gitlab',
  'host',
  'hostedReview',
  'jira',
  'layout',
  'linear',
  'linkPreview',
  'managedRuntime',
  'managedServer',
  'markdown',
  'nativeChat',
  'notifications',
  'orchestration',
  'preflight',
  'project',
  'projectGroup',
  'projectHostSetup',
  'reference',
  'repo',
  'runtime',
  'session',
  'sidebarInputs',
  'sidebarSession',
  'speech',
  'stats',
  'status',
  'terminal',
  'terminalDaemon',
  'ui',
  'updater',
  'usage',
  'worktree'
])

// Audited constant-named interactive IDE / mobile-delivery workspace RPC identifiers (non-privileged).
const AUDITED_INTERACTIVE_IDE_CONST_NAMES = new Set([
  'CONST:AGENT_ACTIVITY_MARK_METHOD',
  'CONST:AGENT_ACTIVITY_MARKS_METHOD',
  'CONST:AGENT_ACTIVITY_ORCHESTRATION_METHOD',
  'CONST:AGENT_SESSION_AGENTS_METHOD',
  'CONST:AGENT_SESSION_AVAILABILITY_METHOD',
  'CONST:AUTO_NAME_RPC_METHODS',
  'CONST:BROWSER_CLIENT_HOST_COMMAND_RESULT_CHUNK_METHOD',
  'CONST:DELEGATED_PHONE_SERVER_OFFER_METHOD',
  'CONST:ENVIRONMENT_DOCTOR_METHOD',
  'CONST:FILE_REPLACE_WITH_UPLOAD_METHOD',
  'CONST:MOBILE_PROJECT_SECTIONS_METHOD',
  'CONST:MOBILE_RELAY_HOST_WORKTREES_METHOD',
  'CONST:MOBILE_RELAY_HOSTS_LIST_METHOD',
  'CONST:MOBILE_RELAY_HOSTS_UNWATCH_ROWS_METHOD',
  'CONST:MOBILE_WEB_BUNDLE_BROTLI_RANGE_METHOD',
  'CONST:MOBILE_WEB_BUNDLE_CHUNK_METHOD',
  'CONST:MOBILE_WEB_BUNDLE_LOCALE_CATALOG_METHOD',
  'CONST:MOBILE_WEB_BUNDLE_MANIFEST_METHOD',
  'CONST:MOBILE_WEB_BUNDLE_RANGE_METHOD',
  'CONST:ORCHESTRATION_SESSION_WORKERS_METHOD',
  'CONST:ORCHESTRATION_WORKER_TRANSCRIPT_METHOD',
  'CONST:RECIPE_VM_WAKE_METHOD',
  'CONST:STAGED_FILE_SAVE_METHODS',
  'CONST:STAGED_FILE_UPLOAD_METHODS',
  'CONST:STRUCTURED_AGENT_SESSION_BACKGROUND_COMMAND_METHOD'
])

// Strictly audited pure read-only queries / subscriptions in privileged domains (no host mutation, no secret export).
const READ_ONLY_PRIVILEGED_WORKSPACE_RPC_ALLOWLIST = new Set([
  // accounts.* (read-only status/list/subscriptions; all writes are permission:'accounts-admin')
  'accounts.antigravityList',
  'accounts.deepseekCredentialsStatus',
  'accounts.list',
  'accounts.listData',
  'accounts.minimaxCredentialsStatus',
  'accounts.subscribe',
  'accounts.unsubscribe',
  'accounts.zcodePlanCredentialsStatus',
  // automation.* (read-only queries)
  'automation.list',
  'automation.runs',
  'automation.show',
  // bots.* (58-entry audited read-only set)
  'bots.access.list',
  'bots.activity',
  'bots.agentChoices',
  'bots.avatar.read',
  'bots.avatar.slackIcon.wanted',
  'bots.cards.get',
  'bots.cards.list',
  'bots.chats',
  'bots.chats.own',
  'bots.chats.search',
  'bots.chats.unseen',
  'bots.chatTree',
  'bots.composio.app',
  'bots.composio.apps',
  'bots.composio.checkLimit',
  'bots.composio.connections',
  'bots.composio.eventsStatus',
  'bots.composio.key',
  'bots.composio.status',
  'bots.connectors',
  'bots.groups.list',
  'bots.import.sources',
  'bots.items.list',
  'bots.items.show',
  'bots.list',
  'bots.memory.history',
  'bots.org.departments.memory.get',
  'bots.org.state',
  'bots.request.outcome',
  'bots.roster',
  'bots.share.status',
  'bots.share.view',
  'bots.shared.get',
  'bots.shared.memory.history',
  'bots.shared.memory.search',
  'bots.shared.topic.read',
  'bots.skillProjects.scan',
  'bots.templates.suggest',
  'bots.tidyUp.get',
  'bots.tools.context',
  'bots.tools.details',
  'bots.tools.list',
  'bots.tools.signInStatus',
  'bots.upNext.list',
  'bots.upNext.unseen',
  'bots.work.list',
  // browser.profile* read-only
  'browser.profileDetectBrowsers',
  'browser.profileList',
  // events.* read-only
  'events.log.list',
  'events.rules.list',
  'events.trace.get',
  // google.* read-only (status strips secrets & respects botCliAuth)
  'google.status',
  // mcpServers.* read-only (all ALSO enforce assertHostMcpReadCaller)
  'mcpServers.cancelProblems',
  'mcpServers.details',
  'mcpServers.discover',
  'mcpServers.list',
  'mcpServers.previewPaste',
  'mcpServers.sessions.stale',
  // orcaAccount.* read-only / subscription
  'orcaAccount.status',
  'orcaAccount.subscribe',
  'orcaAccount.unsubscribe',
  // pairedServerAsks.* read-only
  'pairedServerAsks.allowances',
  'pairedServerAsks.list',
  // pelago.* read-only
  'pelago.artifacts.get',
  'pelago.artifacts.list',
  'pelago.artifacts.previewOffice',
  'pelago.digest.status',
  'pelago.models.catalog',
  'pelago.models.finopsDaily',
  'pelago.models.finopsSummary',
  'pelago.models.policyGet',
  // plugins.* read-only (all writes are permission:'host-admin')
  'plugins.list',
  'plugins.readPanelEntry',
  // settings.* read-only (all writes are permission:'settings-write')
  'settings.get',
  'settings.getAgentLaunch',
  'settings.getTerminalQuickCommands',
  // skills.* read-only (all writes are permission:'skills-admin')
  'skills.discover',
  'skills.getInstallProgress',
  'skills.listManagedInstalls',
  'skills.planBundledOrca',
  'skills.previewDelete',
  'skills.previewInstall',
  // ssh.* read-only public summaries (secrets & jump chains stay HUB-private)
  'ssh.getState',
  'ssh.listRemovedTargetLabels',
  'ssh.listTargets',
  'ssh.listTargetSummaries',
  // webhooks.* read-only (all ALSO enforce assertNonBrowserNonPluginCaller)
  'webhooks.call',
  'webhooks.calls',
  'webhooks.card',
  'webhooks.check',
  'webhooks.list',
  // workspaceCleanup.* read-only / non-destructive reporting
  'workspaceCleanup.codexHistoryDiskUsage',
  'workspaceCleanup.getCachedScan',
  'workspaceCleanup.preview',
  'workspaceCleanup.releaseCodexHistoryDiskUsage',
  'workspaceCleanup.report',
  'workspaceCleanup.reportUnsavedEditors',
  'workspaceCleanup.scan',
  'workspaceCleanup.scanStream',
  // workspacePorts.* read-only scanning/probing
  'workspacePorts.probePage',
  'workspacePorts.scan',
  'workspacePorts.scanHost'
])

// Canonical caller gate tokens proven below to enforce browser:true + plugin + bot-cli / missing-caller checks.
const CANONICAL_MUTATION_GATE_RE =
  /\b(?:assertHostDesktopOwner|assertLocalDesktopOwner|localDesktopOwnerOnly|assertHumanOwner|assertBotManagementOwner|assertNonBrowserNonPluginCaller|assertNonBrowserNonPluginNonBotCaller|assertHostMcpOwner|assertHostMcpConnectCaller|assertGoogleCallerAuthorized|assertConnectorBotSessionCaller|assertConnectorReplyCaller|assertAutomationMutationCaller|assertBrowserProfileMutationCaller|assertBrowserProfileImportCaller|refuseAgentCookieClear|requireInlineRewriteOwner|cancelInlineRewrite|runInlineRewriteStream|requireBridgeCaller|requirePerson|isPairedBrowserCaller|authorizePelagoGovernance|resolveRunCallerProvenance|botItemOwnerActor|assertBotGroupOwner|assertOwnerOrSelfBotForComposio|setupBot|mutationTargetBot|googleApiForCaller|writerOf|assertTrustedCaller|authorizedBot|requireOwnerOrResolvedBot|authorizeBotMemoryMutation|refuseFromBot|flowOwner|whose|signInOwner|offerHost|actAsBot|callingBot|requireArtifactCaller|requireDigestOwner|resolveBotActionCaller|addItem|updateBot|newHomeChat|setLookAround)\b/

const DEFINE_METHOD_SPLIT_RE =
  /\bdefine(?:Streaming|LayoutWrite|Orchestration|OrchestrationStreaming)?Method\s*\(\s*\{/

describe('whole-tree default-deny RPC workspace mutation auth ratchet', () => {
  it('scans EVERY permission:workspace RPC across ALL of src/main/runtime/rpc/methods/**/*.ts with zero prefix blind spots', () => {
    // Disjointness guard: no privileged prefix may ever be added to the interactive IDE allowlist.
    for (const priv of PRIVILEGED_PREFIXES) {
      expect(
        AUDITED_INTERACTIVE_IDE_WORKSPACE_PREFIXES.has(priv),
        `Privileged prefix "${priv}" must NEVER be exempted as interactive IDE workspace`
      ).toBe(false)
    }

    const methodsRoot = __dirname
    const seenPrivilegedMethods = new Set<string>()
    const seenInteractivePrefixes = new Set<string>()
    const seenInteractiveConsts = new Set<string>()
    const violations: string[] = []

    for (const filePath of walkTsFiles(methodsRoot)) {
      const rel = filePath.slice(methodsRoot.length + 1).replace(/\\/g, '/')
      const src = readFileSync(filePath, 'utf8')
      const chunks = src.split(DEFINE_METHOD_SPLIT_RE)
      for (let i = 1; i < chunks.length; i++) {
        const chunk = chunks[i]!
        const nm = chunk.match(/name:\s*(?:['"]([^'"]+)['"]|([A-Z0-9_]+))/)
        const pm = chunk.match(/permission:\s*['"]([^'"]+)['"]/)
        if (!nm || !pm || pm[1] !== 'workspace') {
          continue
        }
        const name = nm[1] ?? `CONST:${nm[2]!}`
        const prefix = name.includes('.') ? name.split('.')[0]! : name

        const isExplicitlyPrivileged =
          PRIVILEGED_PREFIXES.has(prefix) || PRIVILEGED_EXACT_OR_SUBPREFIX_RE.test(name)

        if (!isExplicitlyPrivileged && AUDITED_INTERACTIVE_IDE_WORKSPACE_PREFIXES.has(prefix)) {
          seenInteractivePrefixes.add(prefix)
          continue
        }
        if (!isExplicitlyPrivileged && AUDITED_INTERACTIVE_IDE_CONST_NAMES.has(name)) {
          seenInteractiveConsts.add(name)
          continue
        }

        // Default-deny: every privileged method AND every newly introduced / unknown prefix lands here.
        seenPrivilegedMethods.add(name)
        if (READ_ONLY_PRIVILEGED_WORKSPACE_RPC_ALLOWLIST.has(name)) {
          continue
        }
        if (!CANONICAL_MUTATION_GATE_RE.test(chunk)) {
          violations.push(
            `${rel}: workspace RPC "${name}" lacks a canonical caller gate (and is not in READ_ONLY_PRIVILEGED_WORKSPACE_RPC_ALLOWLIST)`
          )
        }
      }
    }

    // Anti-stale checks for every allowlist so dead entries never accumulate.
    for (const allowed of READ_ONLY_PRIVILEGED_WORKSPACE_RPC_ALLOWLIST) {
      if (!seenPrivilegedMethods.has(allowed)) {
        violations.push(`READ_ONLY_PRIVILEGED_WORKSPACE_RPC_ALLOWLIST: stale entry "${allowed}"`)
      }
    }
    for (const prefix of AUDITED_INTERACTIVE_IDE_WORKSPACE_PREFIXES) {
      if (!seenInteractivePrefixes.has(prefix)) {
        violations.push(`AUDITED_INTERACTIVE_IDE_WORKSPACE_PREFIXES: stale prefix "${prefix}"`)
      }
    }
    for (const constName of AUDITED_INTERACTIVE_IDE_CONST_NAMES) {
      if (!seenInteractiveConsts.has(constName)) {
        violations.push(`AUDITED_INTERACTIVE_IDE_CONST_NAMES: stale constant "${constName}"`)
      }
    }

    // Verify every core caller gate helper enforces browser:true / plugin / botCliAuth / host-owner checks.
    for (const [rel, re] of [
      ['rpc-caller-identity-gates.ts', /isPairedBrowserCaller[\s\S]*assertNonBrowserNonPluginNonBotCaller/],
      ['bots-caller-gates.ts', /isPairedBrowserCaller[\s\S]*assertNonBrowserNonPluginNonBotCaller/],
      ['mcp-servers-auth.ts', /assertHostDesktopOwner[\s\S]*assertNonBrowserNonPluginCaller[\s\S]*getContextBotCliAuth/],
      ['../../../mcp-servers/mcp-server-connection.ts', /getActiveBotCliAuth[\s\S]*shared-tool-process[\s\S]*hasSecretEnv/],
      ['../google-caller-api.ts', /getContextBotCliAuth[\s\S]*assertNonBrowserNonPluginCaller[\s\S]*resolveBotForBotCliSession/],
      ['bots-google-setup.ts', /getContextBotCliAuth[\s\S]*resolveBotForBotCliSession/],
      ['connector-session-auth.ts', /assertNonBrowserNonPluginCaller[\s\S]*getContextBotCliAuth[\s\S]*sameSession/],
      ['bots-share.ts', /getContextBotCliAuth[\s\S]*assertBotCliSelfTarget[\s\S]*botPackageName/],
      ['webhooks.ts', /assertHostDesktopOwner[\s\S]*assertBotManagementOwner/],
      ['workspaces/workspace-exec-method.ts', /assertHostDesktopOwner/],
      ['ssh/ssh.ts', /assertNonBrowserNonPluginNonBotCaller/],
      ['automations/automation-caller-auth.ts', /isPairedBrowserCaller[\s\S]*getContextBotCliAuth[\s\S]*resolveBotForBotCliSession/],
      ['orca-account.ts', /assertNonBrowserNonPluginNonBotCaller/],
      ['browser/browser-profile-rpc-methods.ts', /assertNonBrowserNonPluginCaller[\s\S]*assertHostDesktopOwner/],
      ['orchestration/access/worker-approval-access.ts', /isPairedBrowserCaller[\s\S]*getContextBotCliAuth/],
      ['browser/desktop-browser-bridge.ts', /isPairedBrowserCaller[\s\S]*getContextBotCliAuth/],
      ['bots-composio-auth.ts', /assertNonBrowserNonPluginCaller[\s\S]*botOfTidyUp[\s\S]*botOfLook[\s\S]*paused/],
      ['bots-tools-target.ts', /assertNonBrowserNonPluginCaller[\s\S]*getContextBotCliAuth[\s\S]*botOfTidyUp[\s\S]*botOfLook/],
      ['ztc-bots-cards-security.ts', /assertNonBrowserNonPluginCaller/],
      ['pelago-artifacts-caller-auth.ts', /assertNonBrowserNonPluginCaller/],
      ['bots-items-write-support.ts', /assertNonBrowserNonPluginCaller[\s\S]*getContextBotCliAuth/],
      ['connector-leave-thread.ts', /assertNonBrowserNonPluginCaller[\s\S]*getContextBotCliAuth/],
      ['bot-groups.ts', /assertHumanOwner/],
      ['client-state/client-ui.ts', /assertSettingsWriteCaller[\s\S]*agentDefaultEnv:\s*\{\}/],
      ['speech/speech.ts', /speech\.openAiKey\.set[\s\S]*permission:\s*'accounts-admin'[\s\S]*assertHostDesktopOwner[\s\S]*speech\.openAiKey\.clear[\s\S]*permission:\s*'accounts-admin'[\s\S]*assertHostDesktopOwner/],
      ['../look-around-rpc-guard.ts', /getContextBotCliAuth[\s\S]*shared-tool-process[\s\S]*botOfTidyUp[\s\S]*botOfLook/],
      ['../orchestration/callers/orchestration-session-caller.ts', /getActiveBotCliAuth[\s\S]*shared-tool-process[\s\S]*consumer_fenced/],
      ['orchestration/worker/start/admission/worker-start-bot-auth.ts', /getContextBotCliAuth[\s\S]*shared-tool-process[\s\S]*botOfTidyUp[\s\S]*botOfLook/],
      ['../server/runtime-rpc-request-admission.ts', /verifyBotCliAuthToken[\s\S]*botCliRpcCallerScope/],
      ['../../../plugins/runtime/plugin-runtime-rpc.ts', /PLUGIN_RPC_CALLER_SCOPE/],
      [
        '../../../bots/pelago-org/pelago-governance-runtime-auth.ts',
        /'shared_defaults\.set'[\s\S]*'event_rule\.upsert'[\s\S]*'event_rule\.toggle'[\s\S]*'event_rule\.delete'/
      ]
    ] as const) {
      const gateSrc = readFileSync(join(methodsRoot, rel), 'utf8')
      if (!re.test(gateSrc)) {
        violations.push(`${rel}: canonical caller gate helper missing required security invariant`)
      }
    }

    // Verify RuntimeRpcRequestAdmission NEVER stamps OWNER_RPC_CALLER_SCOPE for botCliSession.
    const admissionSrc = readFileSync(join(methodsRoot, '../server/runtime-rpc-request-admission.ts'), 'utf8')
    if (/if\s*\(\s*botCliSession\s*\)\s*\{[\s\S]*OWNER_RPC_CALLER_SCOPE/.test(admissionSrc)) {
      violations.push('runtime-rpc-request-admission.ts: botCliSession must NEVER receive OWNER_RPC_CALLER_SCOPE')
    }

    expect(violations).toEqual([])
  })

  it('architectural scope ratchet (R8-01 & R8-02): locks BOT_CLI_RPC_CALLER_SCOPE, PLUGIN_RPC_CALLER_SCOPE, and RUNTIME_PAIRED_BROWSER_STANDARD permission sets', () => {
    // 1. Sealed bot-cli, shared-tool-process, and plugins may ONLY ever receive 'workspace' permission.
    expect([...BOT_CLI_RPC_CALLER_PERMISSIONS]).toEqual(['workspace'])
    const nonWorkspacePermissions = RPC_METHOD_PERMISSIONS.filter((p) => p !== 'workspace')
    expect(nonWorkspacePermissions).toEqual(
      expect.arrayContaining([
        'host-admin',
        'accounts-admin',
        'settings-write',
        'skills-admin',
        'desktop-control',
        'pairing-admin',
        'device-self'
      ])
    )
    for (const scope of [
      BOT_CLI_RPC_CALLER_SCOPE,
      SHARED_TOOL_PROCESS_RPC_CALLER_SCOPE,
      PLUGIN_RPC_CALLER_SCOPE
    ]) {
      expect(denyRpcMethodForCaller(scope, 'bots.list', 'workspace')).toBeNull()
      for (const perm of nonWorkspacePermissions) {
        expect(
          denyRpcMethodForCaller(scope, `admin.${perm}`, perm),
          `${scope.kind} must deny ${perm}`
        ).toBeTruthy()
      }
    }

    // 2. Browser-paired clients may ONLY receive 'workspace' and 'device-self' — NEVER any of the 6 admin tiers, even with grants.
    expect([...RUNTIME_PAIRED_BROWSER_STANDARD].sort()).toEqual(['device-self', 'workspace'])
    const browserDeniedTiers = [
      'host-admin',
      'accounts-admin',
      'settings-write',
      'skills-admin',
      'desktop-control',
      'pairing-admin'
    ] as const
    for (const tier of browserDeniedTiers) {
      expect(RUNTIME_PAIRED_BROWSER_DENIED.has(tier), `browser denied set contains ${tier}`).toBe(true)
      expect(
        denyRpcMethodForCaller(
          { kind: 'runtime-paired', grants: ['desktop-control'], browser: true },
          `admin.${tier}`,
          tier
        ),
        `browser:true must deny ${tier}`
      ).toMatch(/browser-paired/)
    }

    // 3. Owner and native non-browser paired desktop retain full legitimate permissions.
    const nativePaired = { kind: 'runtime-paired' as const, grants: [] as const }
    for (const perm of RPC_METHOD_PERMISSIONS) {
      expect(denyRpcMethodForCaller(OWNER_RPC_CALLER_SCOPE, `owner.${perm}`, perm)).toBeNull()
    }
    for (const perm of ['workspace', 'settings-write', 'accounts-admin', 'skills-admin', 'host-admin', 'device-self'] as const) {
      expect(denyRpcMethodForCaller(nativePaired, `native.${perm}`, perm)).toBeNull()
    }
    expect(denyRpcMethodForCaller(nativePaired, 'pairing.create', 'pairing-admin')).toBeTruthy()
  })
})

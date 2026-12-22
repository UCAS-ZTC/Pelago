// Sandboxed command execution (workspace CWD + allowlisted env) and pipeline-route dispatch with preflight hints.
import type {
  PelagoPipelineDefinition,
  PelagoPipelineNode
} from '../../../shared/ztc-bots/pelago-pipeline-contract'
import {
  isLocalTrustedOwnerEventSource,
  type ZtcEventEnvelope
} from '../../../shared/ztc-events/ztc-event-types'
import { collectActiveModelFabricVaultSecrets } from '../../pelago-direct/pelago-direct-model-catalog'
import { scrubDirectToolText } from '../../pelago-direct/pelago-direct-output-sanitizer'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import {
  buildAllowlistedShellEnv,
  runIsolatedShellCommand
} from '../pelago-pipelines/pelago-pipeline-gates'
import {
  isBotOwnedOrHiddenWorkspace,
  resolvePipelineShellCwdRoots
} from '../pelago-pipelines/pelago-pipeline-host-wiring'
import { resolveSafePipelineCwdAsync } from '../pelago-pipelines/pelago-pipeline-shell-cwd'

async function collectRegisteredWorkspaceRoots(runtime: OrcaRuntimeService): Promise<string[]> {
  const roots: string[] = []
  const folders =
    runtime.listVisibleFolderWorkspaces?.() ?? runtime.listFolderWorkspaces?.() ?? []
  for (const folder of folders) {
    const folderPath = folder?.folderPath?.trim()
    if (
      folderPath &&
      !(await isBotOwnedOrHiddenWorkspace(runtime, {
        folderWorkspaceId: folder.id,
        folderPath
      }))
    ) {
      roots.push(folderPath)
    }
  }
  try {
    const listed = await runtime.listManagedWorktrees?.(undefined, Number.MAX_SAFE_INTEGER)
    for (const wt of listed?.worktrees ?? []) {
      const wtPath = wt?.path?.trim()
      if (wtPath && !(await isBotOwnedOrHiddenWorkspace(runtime, { folderPath: wtPath }))) {
        roots.push(wtPath)
      }
    }
  } catch {
    // Worktree catalog unavailable.
  }
  return [...new Set(roots)]
}

/** Resolves a strictly workspace-confined CWD (no homedir fallback, no traversal/UNC/symlink escape). */
export async function resolveEventCommandCwd(
  runtime: OrcaRuntimeService,
  worktreeId?: string,
  rawCwd?: string
): Promise<string> {
  if (worktreeId?.trim()) {
    const scoped = await resolvePipelineShellCwdRoots(runtime, worktreeId.trim(), 'event')
    return resolveSafePipelineCwdAsync(rawCwd, scoped.fallbackCwd, scoped.allowedRoots)
  }
  const roots = await collectRegisteredWorkspaceRoots(runtime)
  if (roots.length === 0) {
    throw new Error(
      'Event rule run_command requires a registered workspace (select a workspace in the rule action); homedir fallback is forbidden.'
    )
  }
  return resolveSafePipelineCwdAsync(rawCwd, roots[0], roots)
}

/** Executes an event rule `run_command` inside a workspace sandbox with strictly allowlisted env vars. */
export async function runSandboxedEventCommand(
  runtime: OrcaRuntimeService,
  input: {
    command: string
    cwd?: string
    worktreeId?: string
    timeoutMs?: number
    env?: Record<string, string>
  }
): Promise<{ exitCode: number | null; stdout: string; stderr: string; timedOut: boolean }> {
  const cwd = await resolveEventCommandCwd(runtime, input.worktreeId, input.cwd)
  const timeoutMs = Math.max(500, Math.min(120_000, input.timeoutMs ?? 30_000))
  const env = buildAllowlistedShellEnv('', input.env ?? {})
  const vaultSecrets = await collectActiveModelFabricVaultSecrets().catch(() => [])
  const outcome = await runIsolatedShellCommand({
    command: input.command,
    cwd,
    timeoutMs,
    env
  })
  return {
    exitCode: outcome.exitCode,
    stdout: scrubDirectToolText(outcome.stdout, vaultSecrets),
    stderr: scrubDirectToolText(outcome.stderr, vaultSecrets),
    timedOut: outcome.timedOut
  }
}

function collectUntrustedEventRestrictedSteps(
  node: PelagoPipelineNode,
  hasWorktree: boolean,
  out: { toolSteps: string[]; unscopedShellGates: string[] }
): void {
  if (node.kind === 'agent_step') {
    const prefersToolSession =
      node.executionMode === 'delegation' ||
      node.executionMode === 'headless' ||
      ((!node.executionMode || node.executionMode === 'auto') &&
        (node.specialty === 'coding' || node.specialty === 'debugging'))
    if (prefersToolSession && node.outputMode !== 'verified_artifact') {
      out.toolSteps.push(node.title || node.id)
    }
    return
  }
  if (node.kind === 'gate_step') {
    if (node.gate.kind === 'shell' && !hasWorktree) {
      out.unscopedShellGates.push(node.title || node.id)
    }
    return
  }
  if (node.kind === 'sequence') {
    for (const child of node.steps) {
      collectUntrustedEventRestrictedSteps(child, hasWorktree, out)
    }
  } else if (node.kind === 'parallel') {
    for (const child of node.branches) {
      collectUntrustedEventRestrictedSteps(child, hasWorktree, out)
    }
  } else if (node.kind === 'loop') {
    for (const child of node.body) {
      collectUntrustedEventRestrictedSteps(child, hasWorktree, out)
    }
  } else if (node.kind === 'branch') {
    for (const child of [...node.thenSteps, ...(node.elseSteps ?? [])]) {
      collectUntrustedEventRestrictedSteps(child, hasWorktree, out)
    }
  }
}

function buildUntrustedEventPipelineWarning(
  def: PelagoPipelineDefinition | undefined,
  eventSource: string,
  hasWorktree: boolean
): string | undefined {
  if (!def) {
    return undefined
  }
  const issues = { toolSteps: [] as string[], unscopedShellGates: [] as string[] }
  collectUntrustedEventRestrictedSteps(def.rootNode, hasWorktree, issues)
  const parts: string[] = []
  if (issues.toolSteps.length > 0) {
    parts.push(
      `Untrusted source "${eventSource}" blocks tool-capable steps (${issues.toolSteps.join(', ')}); switch them to direct_http or verified_artifact.`
    )
  }
  if (issues.unscopedShellGates.length > 0) {
    parts.push(
      `Shell gate(s) (${issues.unscopedShellGates.join(', ')}) require binding a workspace on the event rule.`
    )
  }
  return parts.length > 0 ? parts.join(' ') : undefined
}

export async function runEventPipelineRoute(
  runtime: OrcaRuntimeService,
  args: {
    pipelineId: string
    input: Record<string, unknown>
    worktreeId?: string
    event: ZtcEventEnvelope
    ruleId?: string
    dispatchId?: string
    allowTrustedTools?: boolean
  }
): Promise<{
  summary: string
  runId: string
  pipelineId: string
  warning?: string
  asyncPending?: boolean
}> {
  const { pipelineId, input, worktreeId, event, ruleId, dispatchId, allowTrustedTools } = args
  const isDirectOwnerSource =
    event.source === 'cli' ||
    event.source === 'owner' ||
    (event.type === 'card.action' && event.source.startsWith('card:'))
  const isOptedInTrustedLocal =
    allowTrustedTools === true && Boolean(ruleId) && isLocalTrustedOwnerEventSource(event)
  const isTrustedOwnerSource = isDirectOwnerSource || isOptedInTrustedLocal
  const isOwnerAuthorizedRule = Boolean(ruleId) || isTrustedOwnerSource
  const isUntrustedEventSource = !isTrustedOwnerSource
  const rawAncestors = Array.isArray(event.payload.ancestorPipelineIds)
    ? event.payload.ancestorPipelineIds.filter((x): x is string => typeof x === 'string')
    : []

  let warning: string | undefined
  if (isUntrustedEventSource && runtime.pelagoPipelines.listDefinitions) {
    const defs = await runtime.pelagoPipelines.listDefinitions(false).catch(() => [])
    const targetDef = defs.find((d) => d.pipelineId === pipelineId)
    warning = buildUntrustedEventPipelineWarning(
      targetDef,
      event.source,
      Boolean(worktreeId?.trim())
    )
  }

  const trimmedWorktree = worktreeId?.trim() || undefined
  const run = await runtime.pelagoPipelines.engine.startRun({
    pipelineId,
    input,
    // For trusted owner runs without an explicit worktree override, pass `undefined` so `def.defaultWorktreeId` applies.
    worktreeId: trimmedWorktree !== undefined ? trimmedWorktree : isTrustedOwnerSource ? undefined : null,
    triggerKind: 'event',
    provenance: isOwnerAuthorizedRule ? 'owner' : 'external',
    actsForOwner: isOwnerAuthorizedRule,
    initiatedByBotId: isUntrustedEventSource
      ? (event.actorBotId ?? `event:${event.source}`)
      : (event.actorBotId ?? null),
    untrustedEventSource: isUntrustedEventSource,
    sourceEventRuleId: ruleId ?? null,
    sourceEventDispatchId: dispatchId ?? null,
    correlationId: event.correlationId,
    pipelineDepth: Math.max(0, event.depth) + 1,
    ancestorPipelineIds: rawAncestors
  })

  return {
    summary: warning
      ? `Started pipeline "${pipelineId}" (${run.runId}) · Warning: ${warning}`
      : `Started pipeline "${pipelineId}" (${run.runId})`,
    runId: run.runId,
    pipelineId,
    asyncPending: true,
    ...(warning ? { warning } : {})
  }
}

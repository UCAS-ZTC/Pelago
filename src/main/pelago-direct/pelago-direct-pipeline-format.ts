// Workspace allowlisting and reply formatting helpers for Pelago Direct `/pipeline` slash commands.
import { realpath } from 'node:fs/promises'
import { resolve, sep } from 'node:path'
import { LOCAL_EXECUTION_HOST_ID } from '../../shared/execution-host/execution-host'
import { folderWorkspaceKey, parseWorkspaceKey } from '../../shared/workspace/identity/workspace-scope'
import type {
  PelagoPipelineDefinition,
  PelagoPipelineRun,
  PelagoPipelineStepExecution
} from '../../shared/ztc-bots/pelago-pipeline-contract'
import { sanitizePipelineInlineText } from '../../shared/ztc-bots/pelago-pipeline-slash-parser'
import { botsRootFolder } from '../bots/bot-home'
import { extractPipelineStepWrittenFiles } from '../bots/pelago-pipelines/pelago-pipeline-step-failure'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { windowsFsPath } from '../wsl/filesystem/wsl-unc-drive-fs-path'

function isInsidePath(root: string, candidate: string): boolean {
  const a = process.platform === 'win32' ? root.toLowerCase() : root
  const b = process.platform === 'win32' ? candidate.toLowerCase() : candidate
  if (a === b) {
    return true
  }
  return b.startsWith(a.endsWith(sep) ? a : `${a}${sep}`)
}

/** Allowlists only active local non-bot git worktrees or non-archived folder workspaces. */
export async function resolveAllowedActivePipelineWorkspaceId(
  runtime: OrcaRuntimeService,
  workspaceId: string | null
): Promise<string | null> {
  const trimmed = workspaceId?.trim()
  if (!trimmed) {
    return null
  }
  const botsRoot = resolve(botsRootFolder())
  const botsRootReal = await realpath(windowsFsPath(botsRoot)).catch(() => botsRoot)
  const parsed = parseWorkspaceKey(trimmed)
  if (parsed?.type === 'folder') {
    for (const bot of runtime.bots.list()) {
      if (
        bot.folderWorkspaceId === parsed.folderWorkspaceId ||
        folderWorkspaceKey(bot.folderWorkspaceId) === trimmed
      ) {
        return null
      }
    }
    const fw = (runtime.listFolderWorkspaces?.() ?? []).find(
      (entry) => entry.id === parsed.folderWorkspaceId || folderWorkspaceKey(entry.id) === trimmed
    )
    if (!fw || fw.isArchived || fw.orcadRetained || fw.connectionId) {
      return null
    }
    const real = await realpath(windowsFsPath(fw.folderPath)).catch(() => resolve(fw.folderPath))
    return isInsidePath(botsRootReal, real) ? null : folderWorkspaceKey(fw.id)
  }
  const targetId = parsed?.type === 'worktree' ? parsed.worktreeId : trimmed
  const { worktrees } = await runtime
    .listManagedWorktrees(undefined, Number.MAX_SAFE_INTEGER)
    .catch(() => ({ worktrees: [] }))
  const wt = worktrees.find((entry) => entry.id === targetId || entry.id === trimmed)
  if (!wt || wt.isArchived || (wt.hostId && wt.hostId !== LOCAL_EXECUTION_HOST_ID)) {
    return null
  }
  const real = await realpath(windowsFsPath(wt.path)).catch(() => resolve(wt.path))
  return isInsidePath(botsRootReal, real) ? null : wt.id
}

export function resolvePipelineBySelector(
  defs: readonly PelagoPipelineDefinition[],
  selector: string
): { def: PelagoPipelineDefinition } | { error: string } {
  const exact = defs.find((d) => d.pipelineId === selector)
  if (exact) {
    return { def: exact }
  }
  const lower = selector.toLowerCase()
  const byName = defs.filter((d) => d.name.trim().toLowerCase() === lower)
  if (byName.length === 1) {
    return { def: byName[0]! }
  }
  if (byName.length > 1) {
    const ids = byName.map((d) => `\`${sanitizePipelineInlineText(d.pipelineId, 48)}\``).join(', ')
    return {
      error: `Multiple pipelines match "${sanitizePipelineInlineText(selector, 64)}": ${ids}. Specify the exact pipeline ID.`
    }
  }
  return {
    error: `Pipeline not found: \`${sanitizePipelineInlineText(selector, 64)}\`. Run \`/pipeline list\` to see available pipelines.`
  }
}

export function formatPipelineListReply(
  pipes: readonly PelagoPipelineDefinition[],
  runs: readonly PelagoPipelineRun[]
): string {
  if (pipes.length === 0) {
    return 'No SOP pipelines configured yet. Create or deploy a blueprint in **Automations → Pipelines**.'
  }
  const pipeLines = pipes.slice(0, 20).map((p) => {
    const meta = [
      p.enabled ? 'on' : 'off',
      p.defaultWorktreeId ? 'workspace bound' : '',
      p.schedule?.enabled ? `⏰ ${sanitizePipelineInlineText(p.schedule.cron, 32)}` : ''
    ]
      .filter(Boolean)
      .join(' · ')
    return `- \`${sanitizePipelineInlineText(p.pipelineId, 48)}\` **${sanitizePipelineInlineText(p.name, 64)}** (${meta})`
  })
  if (pipes.length > 20) {
    pipeLines.push(`- … (+${pipes.length - 20} more)`)
  }
  const runLines =
    runs.length > 0
      ? [
          '',
          '**Recent Runs**:',
          ...runs.map(
            (r) =>
              `- \`${sanitizePipelineInlineText(r.runId, 48)}\` [${sanitizePipelineInlineText(r.status, 24)}] ${sanitizePipelineInlineText(r.pipelineName, 48)} ($${r.totalCostUsd.toFixed(4)})`
          )
        ]
      : []
  return ['**SOP Pipelines** *(zero-token)*:', ...pipeLines, ...runLines].join('\n')
}

export function formatPipelineRunStatusReply(
  run: PelagoPipelineRun,
  steps: readonly PelagoPipelineStepExecution[]
): string {
  const stepLines = steps.slice(-8).map((s) => {
    const durMs =
      s.finishedAt != null && s.startedAt != null ? Math.max(0, s.finishedAt - s.startedAt) : null
    const dur = durMs != null ? ` (${(durMs / 1000).toFixed(1)}s)` : ''
    return `  - \`${sanitizePipelineInlineText(s.nodeId, 40)}\` [${sanitizePipelineInlineText(s.status, 20)}] ${sanitizePipelineInlineText(s.nodeTitle, 48)}${dur}`
  })
  const writtenFiles = extractPipelineStepWrittenFiles(steps)
  return [
    `**${sanitizePipelineInlineText(run.pipelineName, 64)}** (\`${sanitizePipelineInlineText(run.runId, 48)}\`)`,
    `- Status: \`${sanitizePipelineInlineText(run.status, 24)}\`${run.pausedReason ? ` (${sanitizePipelineInlineText(run.pausedReason, 32)})` : ''}`,
    `- Cost: $${run.totalCostUsd.toFixed(4)}`,
    ...(run.errorMessage ? [`- Error: ${sanitizePipelineInlineText(run.errorMessage, 240)}`] : []),
    ...(writtenFiles.length > 0
      ? [`- Files: ${writtenFiles.slice(0, 10).map((f) => sanitizePipelineInlineText(f, 120)).join(', ')}`]
      : []),
    ...(stepLines.length > 0 ? ['', '**Steps**:', ...stepLines] : [])
  ].join('\n')
}

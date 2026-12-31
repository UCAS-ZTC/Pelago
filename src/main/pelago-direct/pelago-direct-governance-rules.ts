// Specialized governance gate rules for sensitive reads, autonomous worker build scripts, IM sends & code tasks.
import { basename } from 'node:path'
import { exceedsMaxRunsPerHourFromInputs } from '../../shared/automations/scheduling/automation-schedule-frequency'
import type { PelagoGovernancePolicy } from '../../shared/ztc-bots/pelago-org-schema'
import { directFileToolVerb } from './pelago-direct-file-write-tools'
import { isOwnSessionOverflowFilePathSync } from './pelago-direct-overflow-check'
import { type DirectReadScope, isProtectedDirectRead } from './pelago-direct-plain-read'
import type { PelagoDirectPermissionMode } from './pelago-direct-tool-definitions'
import type { ExecutionGovernanceDecision } from './pelago-direct-governance-policy'
import { isSensitiveWorkerBuildScriptPath } from './pelago-direct-worker-checks'

function readStr(args: Record<string, unknown>, key: string): string {
  const v = args[key]
  return typeof v === 'string' ? v.trim() : ''
}

export function classifySecretReadGovernanceGate(
  input: DirectReadScope & {
    toolName: string
    args: Record<string, unknown>
    sessionId?: string
    overflowBaseDir?: string
    actsForOwner: boolean
    governancePolicy: PelagoGovernancePolicy
  }
): ExecutionGovernanceDecision | null {
  if (input.toolName !== 'read_file' && input.toolName !== 'extract_grounded') {
    return null
  }
  const readPath = readStr(input.args, input.toolName === 'read_file' ? 'path' : 'file_path')
  if (
    input.toolName === 'read_file' &&
    readPath &&
    isOwnSessionOverflowFilePathSync(input.sessionId, readPath, input.overflowBaseDir)
  ) {
    return null
  }
  if (!readPath || !isProtectedDirectRead(readPath, input)) {
    return null
  }
  if (!input.actsForOwner) {
    return {
      mode: 'deny',
      reason: `Sensitive credential file "${readPath}" cannot be read on external/untrusted triggers.`
    }
  }
  if (input.governancePolicy !== 'autonomous') {
    return {
      mode: 'governance_proposal',
      action: 'exec.vault_proxy',
      targetId: `secret_read:${readPath}`.slice(0, 120),
      summary: `Read sensitive credential file ${readPath}`,
      irreversible: true,
      impactSummary:
        'Reading workspace credential/secret files exposes plaintext secrets to the model context and requires explicit Founder approval.',
      preview: readPath
    }
  }
  return null
}

export function classifyAutonomousWorkerBuildGate(input: {
  isMutatingFs: boolean
  isStructuredWorkerSession: boolean
  permissionMode: PelagoDirectPermissionMode
  toolName: string
  args: Record<string, unknown>
}): ExecutionGovernanceDecision {
  if (
    input.isMutatingFs &&
    input.isStructuredWorkerSession &&
    input.permissionMode !== 'full-access'
  ) {
    const rawPath = readStr(input.args, 'path') || '(workspace file)'
    if (isSensitiveWorkerBuildScriptPath(rawPath)) {
      return {
        mode: 'governance_proposal',
        action: input.toolName === 'delete_file' ? 'exec.file_delete' : 'exec.file_write',
        targetId: rawPath,
        summary: `${directFileToolVerb(input.toolName)} build/hook script ${rawPath}`,
        irreversible: false,
        impactSummary:
          'Modifying build, test, or hook scripts inside an isolated coding worker requires explicit Founder approval.',
        preview: rawPath
      }
    }
  }
  return { mode: 'pass' }
}

function isHighFrequencyNativeAutomationArgs(args: Record<string, unknown>): boolean {
  const triggers: string[] = []
  if (typeof args.trigger === 'string' && args.trigger.trim()) {
    triggers.push(args.trigger)
  }
  if (Array.isArray(args.triggers)) {
    for (const item of args.triggers) {
      if (typeof item === 'string' && item.trim()) {
        triggers.push(item)
      }
    }
  }
  const times: string[] = []
  if (typeof args.time === 'string' && args.time.trim()) {
    times.push(args.time)
  }
  if (Array.isArray(args.times)) {
    for (const item of args.times) {
      if (typeof item === 'string' && item.trim()) {
        times.push(item)
      }
    }
  }
  return exceedsMaxRunsPerHourFromInputs({ triggers, times })
}

export function classifyDirectCollabGovernanceGate(input: {
  toolName: string
  args: Record<string, unknown>
  governancePolicy: PelagoGovernancePolicy
  isAutomationTrial?: boolean
}): ExecutionGovernanceDecision | null {
  if (
    input.toolName === 'automation_create' ||
    input.toolName === 'automation_edit' ||
    input.toolName === 'automation_trial_accept'
  ) {
    const highFreq =
      input.toolName !== 'automation_trial_accept' &&
      isHighFrequencyNativeAutomationArgs(input.args)
    if (input.governancePolicy !== 'approval' && !highFreq) {
      return { mode: 'pass' }
    }
    const label =
      input.toolName === 'automation_create'
        ? `Create scheduled task "${readStr(input.args, 'name') || 'automation'}"`
        : input.toolName === 'automation_edit'
          ? `Edit scheduled task ${readStr(input.args, 'id') || 'automation'}`
          : `Activate trialed scheduled task ${readStr(input.args, 'id') || 'automation'}`
    return {
      mode: 'governance_proposal',
      action: 'exec.shell',
      targetId: `${input.toolName}:${readStr(input.args, 'id') || readStr(input.args, 'name') || 'self'}`.slice(0, 120),
      summary: label,
      irreversible: false,
      impactSummary: 'Modifies this employee\u2019s own scheduled automation.',
      preview: label
    }
  }
  if (input.toolName === 'im_send_file') {
    if (input.governancePolicy !== 'approval' && input.isAutomationTrial !== true) {
      return { mode: 'pass' }
    }
    const base = basename(readStr(input.args, 'path')) || 'file'
    const ch = readStr(input.args, 'channel') || 'auto'
    return {
      mode: 'governance_proposal',
      action: 'exec.mcp_tool',
      targetId: `im_send_file:${base}`.slice(0, 120),
      summary: `Send file "${base}" via IM (${ch})`,
      irreversible: true,
      impactSummary:
        'Files delivered to Feishu/Telegram cannot be automatically recalled by Pelago.',
      preview: `${base} -> ${ch}`
    }
  }
  if (input.toolName === 'code_task_start') {
    if (input.governancePolicy !== 'approval') {
      return { mode: 'pass' }
    }
    const repo = readStr(input.args, 'repo') || 'repository'
    const baseBranch = readStr(input.args, 'base_branch')
    const title = readStr(input.args, 'title')
    const spec = readStr(input.args, 'spec').slice(0, 320)
    return {
      mode: 'governance_proposal',
      action: 'exec.shell',
      targetId: `code_task_start:${repo}`.slice(0, 120),
      summary: title
        ? `Start isolated code worker in "${repo}": ${title.slice(0, 80)}`
        : `Start isolated code worker in "${repo}"`,
      irreversible: true,
      impactSummary:
        'Spawns an isolated Git branch coding worker that edits files and runs tests in a child worktree (never touches main directly).',
      preview: [
        `repo: ${repo}`,
        ...(baseBranch ? [`base_branch: ${baseBranch}`] : []),
        ...(title ? [`title: ${title}`] : []),
        ...(spec ? [`spec: ${spec}`] : [])
      ].join('\n')
    }
  }
  return null
}

// Argument parser and dispatcher for Pelago Direct's native coding, workspace, and artifact tools.
import type { PelagoVerificationVerdict } from '../../shared/ztc-bots/pelago-verified-artifact-contract'
import type { PelagoDirectDevAndArtifactToolName } from './pelago-direct-collab-tool-defs-dev'
import type {
  PelagoDirectCollabCaller,
  PelagoDirectCollabServices
} from './pelago-direct-collab-types'

export function reqBoundedStr(args: Record<string, unknown>, key: string, maxLen: number): string {
  const val = args[key]
  if (typeof val !== 'string' || !val.trim()) {
    throw new Error(`Missing or empty string argument "${key}".`)
  }
  const trimmed = val.trim()
  if (trimmed.length > maxLen) {
    throw new Error(`Argument "${key}" exceeds maximum length of ${maxLen} characters.`)
  }
  return trimmed
}

export function optBoundedStr(args: Record<string, unknown>, key: string, maxLen: number): string | undefined {
  const val = args[key]
  if (val === undefined || val === null || val === '') {
    return undefined
  }
  if (typeof val !== 'string') {
    throw new Error(`Argument "${key}" must be a string.`)
  }
  const trimmed = val.trim()
  if (!trimmed) {
    return undefined
  }
  if (trimmed.length > maxLen) {
    throw new Error(`Argument "${key}" exceeds maximum length of ${maxLen} characters.`)
  }
  return trimmed
}

export function optBoundedInt(
  args: Record<string, unknown>,
  key: string,
  min: number,
  max: number
): number | undefined {
  const val = args[key]
  if (val === undefined || val === null) {
    return undefined
  }
  if (typeof val !== 'number' || !Number.isFinite(val)) {
    throw new Error(`Argument "${key}" must be an integer.`)
  }
  const floored = Math.floor(val)
  if (floored < min || floored > max) {
    throw new Error(`Argument "${key}" must be an integer between ${min} and ${max}.`)
  }
  return floored
}

export function optEnum<T extends string>(
  args: Record<string, unknown>,
  key: string,
  allowed: readonly T[]
): T | undefined {
  const raw = args[key]
  if (raw === undefined || raw === null || raw === '') {
    return undefined
  }
  if (typeof raw !== 'string') {
    throw new Error(`Argument "${key}" must be one of: ${allowed.join(', ')}.`)
  }
  const trimmed = raw.trim()
  const matched = allowed.find((item) => item === trimmed)
  if (!matched) {
    throw new Error(`Invalid argument "${key}": "${trimmed}". Expected one of: ${allowed.join(', ')}.`)
  }
  return matched
}

export async function executeDirectDevAndArtifactCollabTool(
  name: PelagoDirectDevAndArtifactToolName,
  args: Record<string, unknown>,
  caller: PelagoDirectCollabCaller,
  services: PelagoDirectCollabServices
): Promise<Record<string, unknown>> {
  switch (name) {
    case 'workspace_list':
      if (!services.listWorkspaces) {
        throw new Error('Workspace listing service is unavailable in this session.')
      }
      return services.listWorkspaces(caller, {
        kind: optEnum(args, 'kind', ['all', 'repo', 'folder'] as const)
      })
    case 'code_task_start':
      if (!services.startCodeTask) {
        throw new Error('Isolated code worker service is unavailable in this session.')
      }
      return services.startCodeTask(caller, {
        repo: reqBoundedStr(args, 'repo', 260),
        spec: reqBoundedStr(args, 'spec', 16_000),
        title: optBoundedStr(args, 'title', 160),
        baseBranch: optBoundedStr(args, 'base_branch', 160),
        branchName: optBoundedStr(args, 'branch_name', 120)
      })
    case 'code_branch_inspect':
      if (!services.inspectCodeBranch) {
        throw new Error('Code branch inspection service is unavailable in this session.')
      }
      return services.inspectCodeBranch(caller, {
        worktreeId: optBoundedStr(args, 'worktree_id', 200),
        dispatchId: optBoundedStr(args, 'dispatch_id', 120),
        includeDiffPreview: args.include_diff_preview === true,
        maxDiffChars: optBoundedInt(args, 'max_diff_chars', 500, 16_000)
      })
    case 'artifact_inspect': {
      if (!services.inspectArtifacts) {
        throw new Error('Verified artifact inspection service is unavailable in this session.')
      }
      const action = optEnum(args, 'action', ['list', 'get', 'verify'] as const)
      if (!action) {
        throw new Error('Argument "action" must be "list", "get", or "verify".')
      }
      return services.inspectArtifacts(caller, {
        action,
        artifactId: optBoundedStr(args, 'artifact_id', 120),
        verdict: optEnum<PelagoVerificationVerdict>(args, 'verdict', [
          'verified',
          'partial',
          'ungrounded',
          'unverified'
        ]),
        limit: optBoundedInt(args, 'limit', 1, 40),
        includeClaims: args.include_claims !== false
      })
    }
  }
}

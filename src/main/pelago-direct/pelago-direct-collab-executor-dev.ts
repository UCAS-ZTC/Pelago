// Argument parser and dispatcher for Pelago Direct's native coding, workspace, and artifact tools.
import type { PelagoVerificationVerdict } from '../../shared/ztc-bots/pelago-verified-artifact-contract'
import type { PelagoDirectDevAndArtifactToolName } from './pelago-direct-collab-tool-defs-dev'
import type { PelagoDirectSubordinateToolName } from './pelago-direct-collab-tool-defs-subordinate'
import type {
  PelagoDirectCollabCaller,
  PelagoDirectCollabMetricInput,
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

function reqRawBoundedStr(
  args: Record<string, unknown>,
  key: string,
  maxLen: number,
  options?: { allowEmpty?: boolean }
): string {
  const val = args[key]
  if (typeof val !== 'string') {
    throw new Error(`Missing or non-string argument "${key}".`)
  }
  if (!options?.allowEmpty && !val.trim()) {
    throw new Error(`Missing or empty string argument "${key}".`)
  }
  if (val.length > maxLen) {
    throw new Error(`Argument "${key}" exceeds maximum length of ${maxLen} characters.`)
  }
  return val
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

export function optStrArray(args: Record<string, unknown>, key: string): string[] | undefined {
  const val = args[key]
  if (val === undefined) {
    return undefined
  }
  if (!Array.isArray(val)) {
    throw new Error(`Argument "${key}" must be an array of strings.`)
  }
  return val
    .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
    .map((v) => v.trim())
}

export function parseMetrics(raw: unknown): PelagoDirectCollabMetricInput[] | undefined {
  if (raw === undefined) {
    return undefined
  }
  if (!Array.isArray(raw)) {
    throw new Error('Argument "metrics" must be an array.')
  }
  const out: PelagoDirectCollabMetricInput[] = []
  for (const item of raw.slice(0, 12)) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      continue
    }
    const rec = item as Record<string, unknown>
    if (
      typeof rec.label !== 'string' ||
      !rec.label.trim() ||
      typeof rec.value !== 'string' ||
      !rec.value.trim()
    ) {
      continue
    }
    const trend =
      rec.trend === 'up' || rec.trend === 'down' || rec.trend === 'flat' ? rec.trend : undefined
    out.push({
      label: rec.label.trim(),
      value: rec.value.trim(),
      ...(typeof rec.delta === 'string' && rec.delta.trim() ? { delta: rec.delta.trim() } : {}),
      ...(trend ? { trend } : {})
    })
  }
  return out
}

export function parseOptionalJsonObject(
  raw: unknown,
  key: string
): Record<string, unknown> | undefined {
  if (raw === undefined || raw === null || raw === '') {
    return undefined
  }
  if (typeof raw === 'object' && !Array.isArray(raw)) {
    return raw as Record<string, unknown>
  }
  if (typeof raw !== 'string') {
    throw new Error(`Argument "${key}" must be a JSON object or JSON object string.`)
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    throw new Error(`Argument "${key}" must be valid JSON.`)
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`Argument "${key}" must be a JSON object.`)
  }
  return parsed as Record<string, unknown>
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

export async function executeDirectSubordinateCollabTool(
  name: PelagoDirectSubordinateToolName,
  args: Record<string, unknown>,
  caller: PelagoDirectCollabCaller,
  services: PelagoDirectCollabServices
): Promise<Record<string, unknown>> {
  switch (name) {
    case 'subordinate_inspect': {
      if (!services.inspectSubordinate) {
        throw new Error('Subordinate inspect service is unavailable in this session.')
      }
      return services.inspectSubordinate(caller, {
        bot: reqBoundedStr(args, 'bot', 120),
        includeMemory: args.include_memory === true,
        includeSkills: args.include_skills === true,
        skillName: optBoundedStr(args, 'skill', 64),
        topicName: optBoundedStr(args, 'topic', 64)
      })
    }
    case 'subordinate_write': {
      if (!services.writeSubordinate) {
        throw new Error('Subordinate staged-write service is unavailable in this session.')
      }
      const target = optEnum(args, 'target', [
        'soul',
        'description',
        'private_memory',
        'private_skill'
      ] as const)
      if (!target) {
        throw new Error(
          'Argument "target" must be "soul", "description", "private_memory", or "private_skill".'
        )
      }
      return services.writeSubordinate(caller, {
        bot: reqBoundedStr(args, 'bot', 120),
        target,
        mode: optEnum(args, 'mode', ['replace', 'append'] as const),
        content: reqRawBoundedStr(args, 'content', 120_000, {
          allowEmpty: target === 'description'
        }),
        topic: optBoundedStr(args, 'topic', 64),
        skill: optBoundedStr(args, 'skill', 64),
        reason: optBoundedStr(args, 'reason', 400),
        dryRun: args.dry_run === true,
        expectedBaseSha256: optBoundedStr(args, 'expected_base_sha256', 64)
      })
    }
    case 'governance_matrix': {
      if (!services.getGovernanceMatrix) {
        throw new Error('Governance matrix service is unavailable in this session.')
      }
      return services.getGovernanceMatrix(caller, {
        bot: optBoundedStr(args, 'bot', 120)
      })
    }
  }
}

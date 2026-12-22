// Argument parser and executor for Pelago Direct's 11 structured native collaboration tools.
import type { PelagoDelegationNotifyPolicy } from '../../shared/ztc-bots/pelago-delegation-contract'
import {
  PELAGO_MODEL_SPECIALTIES,
  PELAGO_ROUTABLE_TIERS,
  type PelagoModelSpecialty,
  type PelagoRoutableTier
} from '../../shared/ztc-bots/pelago-model-registry-schema'
import type { ZtcCardStatus } from '../../shared/ztc-cards/ztc-card-types'
import { scrubDirectToolText } from './pelago-direct-output-sanitizer'
import type { PelagoDirectCollabToolName } from './pelago-direct-collab-tool-defs'
import type { PelagoDirectCollabMetricInput, PelagoDirectCollabServices } from './pelago-direct-collab-types'

function reqStr(args: Record<string, unknown>, key: string): string {
  const val = args[key]
  if (typeof val !== 'string' || !val.trim()) {
    throw new Error(`Missing or empty string argument "${key}".`)
  }
  return val.trim()
}
const optStr = (args: Record<string, unknown>, key: string): string | undefined =>
  typeof args[key] === 'string' && args[key].trim().length > 0 ? args[key].trim() : undefined

function optInt(args: Record<string, unknown>, key: string): number | undefined {
  const val = args[key]
  if (val === undefined) {
    return undefined
  }
  if (typeof val !== 'number' || !Number.isFinite(val)) {
    throw new Error(`Argument "${key}" must be an integer.`)
  }
  return Math.floor(val)
}

function optStrArray(args: Record<string, unknown>, key: string): string[] | undefined {
  const val = args[key]
  if (val === undefined) {
    return undefined
  }
  if (!Array.isArray(val)) {
    throw new Error(`Argument "${key}" must be an array of strings.`)
  }
  return val.filter((v): v is string => typeof v === 'string' && v.trim().length > 0).map((v) => v.trim())
}

function parseMetrics(raw: unknown): PelagoDirectCollabMetricInput[] | undefined {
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
    if (typeof rec.label !== 'string' || !rec.label.trim() || typeof rec.value !== 'string' || !rec.value.trim()) {
      continue
    }
    const trend = rec.trend === 'up' || rec.trend === 'down' || rec.trend === 'flat' ? rec.trend : undefined
    out.push({
      label: rec.label.trim(),
      value: rec.value.trim(),
      ...(typeof rec.delta === 'string' && rec.delta.trim() ? { delta: rec.delta.trim() } : {}),
      ...(trend ? { trend } : {})
    })
  }
  return out
}

function reqBoundedStr(args: Record<string, unknown>, key: string, maxLen: number): string {
  const value = reqStr(args, key)
  if (value.length > maxLen) {
    throw new Error(`Argument "${key}" exceeds maximum length of ${maxLen} characters.`)
  }
  return value
}
function optBoundedStr(args: Record<string, unknown>, key: string, maxLen: number): string | undefined {
  const value = optStr(args, key)
  if (value !== undefined && value.length > maxLen) {
    throw new Error(`Argument "${key}" exceeds maximum length of ${maxLen} characters.`)
  }
  return value
}
function optBoundedInt(args: Record<string, unknown>, key: string, min: number, max: number): number | undefined {
  const value = optInt(args, key)
  if (value !== undefined && (value < min || value > max)) {
    throw new Error(`Argument "${key}" must be an integer between ${min} and ${max}.`)
  }
  return value
}
function optEnum<T extends string>(args: Record<string, unknown>, key: string, allowed: readonly T[]): T | undefined {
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

function parseOptionalJsonObject(raw: unknown, key: string): Record<string, unknown> | undefined {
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

export async function executeDirectCollabTool(
  name: PelagoDirectCollabToolName,
  args: Record<string, unknown>,
  ctx: {
    sessionId: string
    initialBotId?: string | null
    services?: PelagoDirectCollabServices
    secrets: readonly string[]
    cwd?: string
    allowedRoots?: readonly string[]
    readonlyAllowedFiles?: readonly string[]
  }
): Promise<{ text: string; isError: boolean }> {
  const scrub = (raw: string) => scrubDirectToolText(raw, ctx.secrets)
  if (!ctx.services || !ctx.initialBotId) {
    return {
      text: scrub(`Native collaboration tool "${name}" is unavailable in this session.`),
      isError: true
    }
  }
  const caller = { sessionId: ctx.sessionId, initialBotId: ctx.initialBotId }
  try {
    let result: Record<string, unknown>
    switch (name) {
      case 'delegation_dispatch':
        result = await ctx.services.dispatchDelegation(caller, {
          toBot: reqBoundedStr(args, 'to_bot', 120),
          title: reqBoundedStr(args, 'title', 160),
          body: reqBoundedStr(args, 'body', 32_000),
          acceptanceCriteria: optBoundedStr(args, 'acceptance_criteria', 4_000),
          batchId: optBoundedStr(args, 'batch_id', 80),
          expectedCount: optBoundedInt(args, 'expected_count', 1, 200),
          parentDelegationId: optBoundedStr(args, 'parent_delegation_id', 80),
          notifyPolicy: optEnum<PelagoDelegationNotifyPolicy>(args, 'notify_policy', [
            'each',
            'batch_all',
            'fail_fast_cancel'
          ]),
          tier: optEnum<PelagoRoutableTier>(args, 'tier', PELAGO_ROUTABLE_TIERS),
          specialty: optEnum<PelagoModelSpecialty>(args, 'specialty', PELAGO_MODEL_SPECIALTIES),
          taskKind: optEnum<'delegation_code' | 'delegation_general'>(args, 'task_kind', [
            'delegation_code',
            'delegation_general'
          ]),
          timeoutMinutes: optBoundedInt(args, 'timeout_minutes', 1, 1_440)
        })
        break
      case 'delegation_report':
        result = await ctx.services.reportDelegation(caller, {
          delegationId: optBoundedStr(args, 'delegation_id', 80),
          summary: reqBoundedStr(args, 'summary', 32_000),
          deliverablePaths: optStrArray(args, 'deliverable_paths'),
          artifactIds: optStrArray(args, 'artifact_ids')
        })
        break
      case 'delegation_escalate':
        result = await ctx.services.escalateDelegation(caller, {
          delegationId: optBoundedStr(args, 'delegation_id', 80),
          reason: reqBoundedStr(args, 'reason', 4_000),
          severity: optEnum(args, 'severity', ['warn', 'blocker'] as const)
        })
        break
      case 'delegation_action': {
        const action = optEnum(args, 'action', ['accept', 'reject', 'cancel'] as const)
        if (!action) {
          throw new Error('Argument "action" must be "accept", "reject", or "cancel".')
        }
        result = await ctx.services.actOnDelegation(caller, {
          delegationId: reqBoundedStr(args, 'delegation_id', 80),
          action,
          feedback: optBoundedStr(args, 'feedback', 4_000)
        })
        break
      }
      case 'delegation_list':
        result = await ctx.services.listDelegations(caller, {
          batchId: optBoundedStr(args, 'batch_id', 80),
          activeOnly: args.active_only === true ? true : undefined,
          limit: optBoundedInt(args, 'limit', 1, 50)
        })
        break
      case 'dashboard_card_upsert': {
        const status = optEnum<ZtcCardStatus>(args, 'status', [
          'ok',
          'warn',
          'error',
          'info',
          'neutral'
        ])
        const spanRaw = args.span
        if (spanRaw !== undefined && spanRaw !== null && spanRaw !== 1 && spanRaw !== 2) {
          throw new Error('Argument "span" must be 1 or 2.')
        }
        result = await ctx.services.upsertDashboardCard(caller, {
          cardId: reqBoundedStr(args, 'card_id', 80),
          title: reqBoundedStr(args, 'title', 160),
          subtitle: optBoundedStr(args, 'subtitle', 240),
          status,
          markdown: optBoundedStr(args, 'markdown', 24_000),
          metrics: parseMetrics(args.metrics),
          tags: optStrArray(args, 'tags'),
          shared: args.shared === true,
          span: spanRaw === 2 ? 2 : spanRaw === 1 ? 1 : undefined
        })
        break
      }
      case 'pipeline_list':
        result = await ctx.services.listPipelines(caller, {
          enabledOnly: args.enabled_only !== false
        })
        break
      case 'pipeline_run':
        result = await ctx.services.runPipeline(caller, {
          pipelineId: reqBoundedStr(args, 'pipeline_id', 120),
          input: parseOptionalJsonObject(args.input_json, 'input_json'),
          worktreeId: optBoundedStr(args, 'worktree_id', 160)
        })
        break
      case 'pipeline_run_status':
        result = await ctx.services.getPipelineRunStatus(caller, {
          runId: optBoundedStr(args, 'run_id', 120),
          pipelineId: optBoundedStr(args, 'pipeline_id', 120),
          limit: optBoundedInt(args, 'limit', 1, 25)
        })
        break
      case 'shared_memory_read': {
        const scope = optEnum(args, 'scope', ['company', 'department'] as const)
        if (!scope) {
          throw new Error('Argument "scope" must be "company" or "department".')
        }
        result = await ctx.services.readSharedMemory(caller, {
          scope,
          departmentId: optBoundedStr(args, 'department_id', 80),
          query: optBoundedStr(args, 'query', 240)
        })
        break
      }
      case 'shared_memory_write': {
        const scope = optEnum(args, 'scope', ['company', 'department'] as const)
        if (!scope) {
          throw new Error('Argument "scope" must be "company" or "department".')
        }
        result = await ctx.services.writeSharedMemory(caller, {
          scope,
          mode: optEnum(args, 'mode', ['append', 'replace'] as const) ?? 'append',
          text: reqBoundedStr(args, 'text', scope === 'company' ? 2_000 : 120_000),
          departmentId: optBoundedStr(args, 'department_id', 80),
          reason: optBoundedStr(args, 'reason', 500),
          artifactId: optBoundedStr(args, 'artifact_id', 120)
        })
        break
      }
      case 'im_send_file':
        if (!ctx.services.sendImFile) {
          throw new Error('IM file delivery service is unavailable in this session.')
        }
        result = await ctx.services.sendImFile(caller, {
          path: reqBoundedStr(args, 'path', 512),
          caption: optBoundedStr(args, 'caption', 800),
          channel: optEnum(args, 'channel', ['feishu', 'telegram'] as const),
          cwd: ctx.cwd ?? '',
          allowedRoots: ctx.allowedRoots,
          readonlyAllowedFiles: ctx.readonlyAllowedFiles,
          secrets: ctx.secrets
        })
        break
    }
    return { text: scrub(JSON.stringify(result, null, 2)), isError: false }
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error)
    return { text: scrub(`Error (${name}): ${msg}`), isError: true }
  }
}

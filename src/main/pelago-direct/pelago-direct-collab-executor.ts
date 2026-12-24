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
import {
  executeDirectDevAndArtifactCollabTool,
  optBoundedInt,
  optBoundedStr,
  optEnum,
  reqBoundedStr
} from './pelago-direct-collab-executor-dev'
import {
  isPelagoDirectA2aToolName,
  type PelagoDirectCollabToolName
} from './pelago-direct-collab-tool-defs'
import type { PelagoDirectCollabMetricInput, PelagoDirectCollabServices } from './pelago-direct-collab-types'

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
    interactionMode?: string
    pinnedA2aAnchor?: string | null
    signal?: AbortSignal
  }
): Promise<{ text: string; isError: boolean; untrustedSourceLabel?: string }> {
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
    let untrustedSourceLabel: string | undefined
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
      case 'workspace_list':
      case 'code_task_start':
      case 'code_branch_inspect':
      case 'artifact_inspect':
        result = await executeDirectDevAndArtifactCollabTool(name, args, caller, ctx.services)
        break
      case 'a2a_list_peers': {
        if (!ctx.services.listA2aPeers) {
          throw new Error('Cross-team A2A service is unavailable in this session.')
        }
        const out = await ctx.services.listA2aPeers(
          caller,
          {
            refreshPeerId: optBoundedStr(args, 'refresh_peer_id', 120),
            interactionMode: ctx.interactionMode,
            secrets: ctx.secrets
          },
          ctx.signal
        )
        result = out.result
        untrustedSourceLabel = out.untrustedSourceLabel
        break
      }
      case 'a2a_delegate': {
        if (!ctx.services.delegateA2a) {
          throw new Error('Cross-team A2A service is unavailable in this session.')
        }
        const out = await ctx.services.delegateA2a(
          caller,
          {
            peerId: reqBoundedStr(args, 'peer_id', 120),
            prompt: reqBoundedStr(args, 'prompt', 16_000),
            skillId: optBoundedStr(args, 'skill_id', 120),
            context: parseOptionalJsonObject(args.context_json, 'context_json'),
            timeoutSeconds: optBoundedInt(args, 'timeout_seconds', 5, 180),
            secrets: ctx.secrets,
            expectedToctouAnchor: ctx.pinnedA2aAnchor
          },
          ctx.signal
        )
        result = out.result
        untrustedSourceLabel = out.untrustedSourceLabel
        break
      }
    }
    return {
      text: scrub(JSON.stringify(result, null, 2)),
      isError: false,
      ...(untrustedSourceLabel ? { untrustedSourceLabel } : {})
    }
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error)
    return {
      text: scrub(`Error (${name}): ${msg}`),
      isError: true,
      // Always fence remote A2A errors so attacker-controlled peer error messages cannot bypass untrusted framing.
      ...(isPelagoDirectA2aToolName(name)
        ? { untrustedSourceLabel: 'External A2A peer error output' }
        : {})
    }
  }
}

// Shared contract for employee-initiated skip-step and outside-tool approval requests (`approval_request`).
import type { PelagoGovernancePolicy } from './pelago-org-schema'

export const PELAGO_MATTER_REQUEST_ACTION = 'approval.matter_request' as const

export const PELAGO_MATTER_REQUEST_KINDS = ['skip-step', 'use-tool'] as const
export type PelagoMatterRequestKind = (typeof PELAGO_MATTER_REQUEST_KINDS)[number]

export type PelagoMatterRequestBoundary = 'skip_step' | 'outside_tool'

export const PELAGO_MATTER_REQUEST_TARGET_KINDS = [
  'pipeline_gate',
  'pipeline_must_use_tools',
  'presentation_grounding',
  'delegation_review',
  'tool_web',
  'tool_browser',
  'tool_vault',
  'tool_server',
  'tool_mcp',
  'tool_a2a'
] as const
export type PelagoMatterRequestTargetKind = (typeof PELAGO_MATTER_REQUEST_TARGET_KINDS)[number]

export type PelagoMatterRequestPayload = {
  kind: 'matter_request'
  requestKind: PelagoMatterRequestKind
  boundary: PelagoMatterRequestBoundary
  targetKind: PelagoMatterRequestTargetKind
  canonicalTarget: string
  displayTarget: string
  what: string
  why: string
  sessionId: string
  mainSessionId?: string
  matterKey: string
  taskKey?: string
  delegationId?: string | null
  pipelineRunId?: string | null
  /** The scheduled task the chat is running, when no task was handed down. */
  scheduledTask?: string
  /** Gate kind when `targetKind === 'pipeline_gate'`, used for owner-only routing and skip-impact copy. */
  gateKind?: 'grounding' | 'json_path' | 'shell' | 'human_approval'
  /** The workflow this belongs to and what its step was told to do: the manager may not know either. */
  workflowName?: string
  stepInstructions?: string
  /** Plain-language summary of what verification or check will be skipped if approved. */
  missedCheck?: string
  governancePolicy: PelagoGovernancePolicy
  ownerOnlyApproval?: boolean
}

export function readMatterRequestPayload(
  raw: string | null | undefined
): PelagoMatterRequestPayload | null {
  if (!raw?.trim()) {
    return null
  }
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return null
    }
    const rec = parsed as Record<string, unknown>
    if (
      rec.kind !== 'matter_request' ||
      (rec.requestKind !== 'skip-step' && rec.requestKind !== 'use-tool') ||
      (rec.boundary !== 'skip_step' && rec.boundary !== 'outside_tool') ||
      typeof rec.targetKind !== 'string' ||
      !(PELAGO_MATTER_REQUEST_TARGET_KINDS as readonly string[]).includes(rec.targetKind) ||
      typeof rec.canonicalTarget !== 'string' ||
      !rec.canonicalTarget.trim() ||
      typeof rec.displayTarget !== 'string' ||
      typeof rec.what !== 'string' ||
      typeof rec.why !== 'string' ||
      typeof rec.sessionId !== 'string' ||
      typeof rec.matterKey !== 'string'
    ) {
      return null
    }
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: fields validated above.
    return rec as unknown as PelagoMatterRequestPayload
  } catch {
    return null
  }
}

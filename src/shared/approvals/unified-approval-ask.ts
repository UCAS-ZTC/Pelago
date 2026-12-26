export type UnifiedApprovalAskSource =
  | 'external_cli_gate'
  | 'structured_approval'
  | 'structured_question'
  | 'governance_proposal'

export type UnifiedApprovalAskOptionKind = 'allow_once' | 'allow_always' | 'deny' | 'text'

export type UnifiedApprovalAskOption = {
  id: string
  label: string
  kind: UnifiedApprovalAskOptionKind
}

export type ExternalCliGateAgent = 'claude' | 'codex' | 'grok'
export type ExternalCliGateFailPolicy = 'fail-open' | 'fail-closed'

export type UnifiedApprovalAsk = {
  askId: string
  screenAskId: string
  source: UnifiedApprovalAskSource
  agent?: ExternalCliGateAgent | string
  sessionId: string
  paneKey?: string
  worktreeId?: string | null
  botId?: string | null
  botName?: string | null
  toolName: string
  title: string
  detail: string | null
  command?: string | null
  argsPreview?: string | null
  failPolicy?: ExternalCliGateFailPolicy
  danger?: boolean
  options: UnifiedApprovalAskOption[]
  createdAt: number
  expiresAt?: number
}

export type ExternalCliAskResolutionDecision = 'allow' | 'deny'

export type ExternalCliAskLifecycleEvent =
  | { kind: 'opened'; ask: UnifiedApprovalAsk }
  | {
      kind: 'resolved'
      ask: UnifiedApprovalAsk
      decision: ExternalCliAskResolutionDecision
      resolvedBy: string
      reason?: string
    }
  | {
      kind: 'expired'
      ask: UnifiedApprovalAsk
      outcome: 'allowed_fail_open' | 'denied_fail_closed'
      why: 'timeout' | 'disconnect' | 'shutdown'
    }

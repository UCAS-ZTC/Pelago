// Safe pipeline gate approval / escalated retry handler for IM Bridge note replies (trilingual).
import { computeScreenAskIdForProposal } from '../../shared/approvals/screen-ask-id'
import { resolveHostDigestLocale } from '../bots/pelago-org/pelago-operating-digest-labels'
import { decideAndApplyPelagoProposal } from '../bots/pelago-org/pelago-proposal-decision'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { sanitizeImInlineText } from './im-bridge-command-format'
import { imCopy, type ImBridgeLocale } from './im-bridge-i18n'

type GateRetryCopy = {
  expired: string
  notWaiting: (runId: string) => string
  staleCard: string
  approved: (runId: string) => string
  submitFailed: (detail: string) => string
  retried: (runId: string) => string
  notResumable: (runId: string) => string
  resumeFailed: (detail: string) => string
}

const GATE_COPY: Record<ImBridgeLocale, GateRetryCopy> = {
  en: {
    expired: 'This pipeline gate approval has already been handled or expired.',
    notWaiting: (r) => `Pipeline \`${r}\` is not currently waiting at a gate.`,
    staleCard: 'This approval card is outdated; the pipeline has already moved on.',
    approved: (r) => `✅ Approved gate with your note and resumed pipeline \`${r}\`.`,
    submitFailed: (d) => `Gate submission failed: ${d}`,
    retried: (r) => `✅ Resumed and retried pipeline \`${r}\` with your revision note.`,
    notResumable: (r) => `Pipeline \`${r}\` cannot be resumed from this gate card.`,
    resumeFailed: (d) => `Failed to resume pipeline: ${d}`
  },
  zh: {
    expired: '该流水线门禁审批已处理或已过期。',
    notWaiting: (r) => `流水线 \`${r}\` 当前未处于等待门禁状态。`,
    staleCard: '该审批卡片已过时，流水线已进入后续阶段。',
    approved: (r) => `✅ 已附带你的意见通过门禁并继续流水线 \`${r}\`。`,
    submitFailed: (d) => `门禁提交失败：${d}`,
    retried: (r) => `✅ 已按你的意见恢复并重跑流水线 \`${r}\`。`,
    notResumable: (r) => `流水线 \`${r}\` 当前不可通过门禁卡片恢复。`,
    resumeFailed: (d) => `流水线恢复失败：${d}`
  },
  'zh-Hant': {
    expired: '該產線門禁審批已處理或已過期。',
    notWaiting: (r) => `產線 \`${r}\` 目前未處於等待門禁狀態。`,
    staleCard: '該審批卡片已過時，產線已進入後續階段。',
    approved: (r) => `✅ 已附帶你的意見通過門禁並繼續產線 \`${r}\`。`,
    submitFailed: (d) => `門禁提交失敗：${d}`,
    retried: (r) => `✅ 已依你的意見恢復並重跑產線 \`${r}\`。`,
    notResumable: (r) => `產線 \`${r}\` 目前無法透過門禁卡片恢復。`,
    resumeFailed: (d) => `產線恢復失敗：${d}`
  }
}

export async function retryRuntimePipelineGateWithNote(
  runtime: OrcaRuntimeService,
  input: {
    proposalId: string
    runId: string
    expectedScreenAskId?: string
    expectedStepExecId?: string
    note: string
    locale?: ImBridgeLocale
  }
): Promise<{ ok: boolean; message: string }> {
  const locale = input.locale ?? resolveHostDigestLocale(runtime)
  const copy = GATE_COPY[locale]
  const conflictMessage = imCopy(locale).stalePromptConflict409
  try {
    const proposal = await runtime.pelagoOrg.getProposal(input.proposalId)
    if (!proposal || proposal.status !== 'pending' || proposal.action !== 'pipeline.gate_approval') {
      return { ok: false, message: copy.expired }
    }
    if (
      input.expectedScreenAskId &&
      computeScreenAskIdForProposal(proposal) !== input.expectedScreenAskId
    ) {
      return { ok: false, message: conflictMessage }
    }
    const liveRun = await runtime.pelagoPipelines.getRun(input.runId)
    const safeRunId = sanitizeImInlineText(input.runId, 48)
    if (!liveRun || liveRun.status !== 'input-required') {
      return { ok: false, message: copy.notWaiting(safeRunId) }
    }
    if (
      (liveRun.cursor.pendingApprovalProposalId &&
        liveRun.cursor.pendingApprovalProposalId !== input.proposalId) ||
      (input.expectedStepExecId &&
        liveRun.cursor.pendingGateStepExecId &&
        liveRun.cursor.pendingGateStepExecId !== input.expectedStepExecId)
    ) {
      return { ok: false, message: copy.staleCard }
    }
    if (liveRun.pausedReason === 'human_approval') {
      const decided = await decideAndApplyPelagoProposal(runtime, {
        proposalId: input.proposalId,
        decision: 'approved',
        note: input.note,
        ...(input.expectedScreenAskId ? { expectedScreenAskId: input.expectedScreenAskId } : {}),
        origin: 'im-bridge'
      })
      if (!decided.ok && decided.code === 'screen_ask_conflict') {
        return { ok: false, message: conflictMessage }
      }
      return decided.ok
        ? { ok: true, message: copy.approved(safeRunId) }
        : { ok: false, message: copy.submitFailed(decided.message) }
    }
    if (liveRun.pausedReason === 'gate_escalated') {
      if (input.expectedScreenAskId) {
        const latest = await runtime.pelagoOrg.getProposal(input.proposalId)
        if (
          !latest ||
          latest.status !== 'pending' ||
          computeScreenAskIdForProposal(latest) !== input.expectedScreenAskId
        ) {
          return { ok: false, message: conflictMessage }
        }
      }
      await runtime.pelagoPipelines.engine.resumeRun(input.runId, input.note, { mode: 'retry' })
      return { ok: true, message: copy.retried(safeRunId) }
    }
    return { ok: false, message: copy.notResumable(safeRunId) }
  } catch (err) {
    return {
      ok: false,
      message: copy.resumeFailed(err instanceof Error ? err.message : String(err))
    }
  }
}

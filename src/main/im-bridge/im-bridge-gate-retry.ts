// Safe pipeline gate approval / escalated retry handler for IM Bridge note replies.
import { decideAndApplyPelagoProposal } from '../bots/pelago-org/pelago-proposal-decision'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { sanitizeImInlineText } from './im-bridge-command-format'

export async function retryRuntimePipelineGateWithNote(
  runtime: OrcaRuntimeService,
  input: {
    proposalId: string
    runId: string
    expectedStepExecId?: string
    note: string
  }
): Promise<{ ok: boolean; message: string }> {
  try {
    const proposal = await runtime.pelagoOrg.getProposal(input.proposalId)
    if (!proposal || proposal.status !== 'pending' || proposal.action !== 'pipeline.gate_approval') {
      return { ok: false, message: '该流水线门禁审批已处理或已过期。' }
    }
    const liveRun = await runtime.pelagoPipelines.getRun(input.runId)
    const safeRunId = sanitizeImInlineText(input.runId, 48)
    if (!liveRun || liveRun.status !== 'input-required') {
      return { ok: false, message: `流水线 \`${safeRunId}\` 当前未处于等待门禁状态。` }
    }
    if (
      (liveRun.cursor.pendingApprovalProposalId &&
        liveRun.cursor.pendingApprovalProposalId !== input.proposalId) ||
      (input.expectedStepExecId &&
        liveRun.cursor.pendingGateStepExecId &&
        liveRun.cursor.pendingGateStepExecId !== input.expectedStepExecId)
    ) {
      return { ok: false, message: '该审批卡片已过时，流水线已进入后续阶段。' }
    }
    if (liveRun.pausedReason === 'human_approval') {
      const decided = await decideAndApplyPelagoProposal(runtime, {
        proposalId: input.proposalId,
        decision: 'approved',
        note: input.note,
        origin: 'im-bridge'
      })
      return decided.ok
        ? { ok: true, message: `✅ 已附带你的意见通过门禁并继续流水线 \`${safeRunId}\`。` }
        : { ok: false, message: `门禁提交失败：${decided.message}` }
    }
    if (liveRun.pausedReason === 'gate_escalated') {
      await runtime.pelagoPipelines.engine.resumeRun(input.runId, input.note, { mode: 'retry' })
      return { ok: true, message: `✅ 已按你的意见恢复并重跑流水线 \`${safeRunId}\`。` }
    }
    return { ok: false, message: `流水线 \`${safeRunId}\` 当前不可通过门禁卡片恢复。` }
  } catch (err) {
    return {
      ok: false,
      message: `流水线恢复失败：${err instanceof Error ? err.message : String(err)}`
    }
  }
}

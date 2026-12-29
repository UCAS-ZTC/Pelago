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
    expired: 'This approval has already been handled or has expired.',
    notWaiting: (r) => `Workflow run \`${r}\` is not waiting for a decision now.`,
    staleCard: 'This card is out of date; the workflow has already moved on.',
    approved: (r) => `✅ Approved with your note. The workflow continues (\`${r}\`).`,
    submitFailed: (d) => `Your decision could not be sent: ${d}`,
    retried: (r) => `✅ The workflow does the step again with your note (\`${r}\`).`,
    notResumable: (r) => `Workflow run \`${r}\` cannot be continued from this card.`,
    resumeFailed: (d) => `The workflow could not continue: ${d}`
  },
  zh: {
    expired: '这项审批已经处理过，或已过期。',
    notWaiting: (r) => `工作流程 \`${r}\` 现在没有在等你决定。`,
    staleCard: '这张卡片已过时，工作流程已经往下走了。',
    approved: (r) => `✅ 已带着你的意见批准，工作流程继续进行（\`${r}\`）。`,
    submitFailed: (d) => `你的决定没有提交成功：${d}`,
    retried: (r) => `✅ 工作流程会按你的意见重做这一步（\`${r}\`）。`,
    notResumable: (r) => `工作流程 \`${r}\` 不能从这张卡片继续。`,
    resumeFailed: (d) => `工作流程没能继续：${d}`
  },
  'zh-Hant': {
    expired: '這項審批已經處理過，或已過期。',
    notWaiting: (r) => `工作流程 \`${r}\` 現在沒有在等你決定。`,
    staleCard: '這張卡片已過時，工作流程已經往下走了。',
    approved: (r) => `✅ 已帶著你的意見批准，工作流程繼續進行（\`${r}\`）。`,
    submitFailed: (d) => `你的決定沒有提交成功：${d}`,
    retried: (r) => `✅ 工作流程會依你的意見重做這一步（\`${r}\`）。`,
    notResumable: (r) => `工作流程 \`${r}\` 不能從這張卡片繼續。`,
    resumeFailed: (d) => `工作流程沒能繼續：${d}`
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

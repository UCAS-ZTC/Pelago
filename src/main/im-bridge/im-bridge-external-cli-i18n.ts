// Trilingual ('en' | 'zh' | 'zh-Hant') copy for IM Bridge external CLI ask cards & /approve|/deny commands.
import type { ImBridgeLocale } from './im-bridge-i18n'

export type ImExternalCliCopy = {
  askIdLabel: string
  policyLabel: string
  cliAskTitle: (agentLabel: string, resolved: boolean) => string
  cliAskNoLongerPending: string
  cliAskResolverInactive: string
  cliAskAllowedVia: (ch: string) => string
  cliAskDeniedVia: (ch: string) => string
  cliAskAllowedBy: (by: string) => string
  cliAskDeniedBy: (by: string) => string
  cliAskExpiredFailClosed: string
  cliAskExpired: string
  slashUsage: (cmdName: string) => string
  slashRequireScreenAskId: (
    cmdName: string,
    id: string,
    liveScreenAskId: string,
    preview: string
  ) => string
  slashAllowedCli: (tool: string, screenAskId: string) => string
  slashDeniedCli: (tool: string, screenAskId: string) => string
  slashApprovedProposal: (shortId: string) => string
  slashRejectedProposal: (shortId: string) => string
  slashNoMatchingApproval: (selector: string) => string
  slashApprovalFailed: string
}

const EN_CLI_COPY: ImExternalCliCopy = {
  askIdLabel: 'Ask ID',
  policyLabel: 'Policy',
  cliAskTitle: (agent, resolved) =>
    resolved ? `CLI Tool Resolved · ${agent}` : `CLI Tool Approval · ${agent}`,
  cliAskNoLongerPending: 'Approval no longer pending.',
  cliAskResolverInactive: 'External CLI gate resolver is not active.',
  cliAskAllowedVia: (ch) => `Allowed via ${ch}.`,
  cliAskDeniedVia: (ch) => `Denied via ${ch}.`,
  cliAskAllowedBy: (by) => `Allowed (${by}).`,
  cliAskDeniedBy: (by) => `Denied (${by}).`,
  cliAskExpiredFailClosed: 'Expired and denied (fail-closed).',
  cliAskExpired: 'Expired.',
  slashUsage: (name) =>
    name === 'approve'
      ? 'Usage: /approve <screenAskId> or /approve <askId|proposalId> <expectedScreenAskId>'
      : 'Usage: /deny <askId|proposalId|screenAskId> [expectedScreenAskId]',
  slashRequireScreenAskId: (cmdName, id, screenAskId, preview) =>
    [
      `To prevent approving a changed command, \`/${cmdName}\` by ID requires the exact \`screenAskId\`.`,
      `- Live action: ${preview}`,
      `- Confirm with: \`/${cmdName} ${id} ${screenAskId}\` (or \`/${cmdName} ${screenAskId}\`)`
    ].join('\n'),
  slashAllowedCli: (tool, screenAskId) => `Allowed **${tool}** (\`${screenAskId}\`).`,
  slashDeniedCli: (tool, screenAskId) => `Denied **${tool}** (\`${screenAskId}\`).`,
  slashApprovedProposal: (shortId) => `Approved governance proposal \`${shortId}\`.`,
  slashRejectedProposal: (shortId) => `Rejected governance proposal \`${shortId}\`.`,
  slashNoMatchingApproval: (selector) => `No pending approval matching "${selector}".`,
  slashApprovalFailed: 'Approval resolution failed.'
}

const ZH_CLI_COPY: ImExternalCliCopy = {
  askIdLabel: '请求 ID',
  policyLabel: '策略',
  cliAskTitle: (agent, resolved) =>
    resolved ? `外部 CLI 工具已处理 · ${agent}` : `外部 CLI 工具审批 · ${agent}`,
  cliAskNoLongerPending: '该审批已不再处于待处理状态。',
  cliAskResolverInactive: '外部 CLI 门禁处理器当前未激活。',
  cliAskAllowedVia: (ch) => `已通过 ${ch} 允许。`,
  cliAskDeniedVia: (ch) => `已通过 ${ch} 拒绝。`,
  cliAskAllowedBy: (by) => `已允许（${by}）。`,
  cliAskDeniedBy: (by) => `已拒绝（${by}）。`,
  cliAskExpiredFailClosed: '已超时并按严格门禁策略拒绝（fail-closed）。',
  cliAskExpired: '已过期。',
  slashUsage: (name) =>
    name === 'approve'
      ? '用法：/approve <screenAskId> 或 /approve <askId|proposalId> <expectedScreenAskId>'
      : '用法：/deny <askId|proposalId|screenAskId> [expectedScreenAskId]',
  slashRequireScreenAskId: (cmdName, id, screenAskId, preview) =>
    [
      `为防止批准已变更的命令，按 ID 执行 \`/${cmdName}\` 时必须携带精确的 \`screenAskId\`。`,
      `- 当前待审批动作：${preview}`,
      `- 确认指令：\`/${cmdName} ${id} ${screenAskId}\`（或 \`/${cmdName} ${screenAskId}\`）`
    ].join('\n'),
  slashAllowedCli: (tool, screenAskId) => `已允许 **${tool}**（\`${screenAskId}\`）。`,
  slashDeniedCli: (tool, screenAskId) => `已拒绝 **${tool}**（\`${screenAskId}\`）。`,
  slashApprovedProposal: (shortId) => `已批准治理提案 \`${shortId}\`。`,
  slashRejectedProposal: (shortId) => `已拒绝治理提案 \`${shortId}\`。`,
  slashNoMatchingApproval: (selector) => `未找到匹配 "${selector}" 的待审批项。`,
  slashApprovalFailed: '审批处理失败。'
}

const ZH_HANT_CLI_COPY: ImExternalCliCopy = {
  askIdLabel: '請求 ID',
  policyLabel: '策略',
  cliAskTitle: (agent, resolved) =>
    resolved ? `外部 CLI 工具已處理 · ${agent}` : `外部 CLI 工具審批 · ${agent}`,
  cliAskNoLongerPending: '該審批已不再處於待處理狀態。',
  cliAskResolverInactive: '外部 CLI 門禁處理器目前未啟用。',
  cliAskAllowedVia: (ch) => `已透過 ${ch} 允許。`,
  cliAskDeniedVia: (ch) => `已透過 ${ch} 拒絕。`,
  cliAskAllowedBy: (by) => `已允許（${by}）。`,
  cliAskDeniedBy: (by) => `已拒絕（${by}）。`,
  cliAskExpiredFailClosed: '已逾時並依嚴格門禁策略拒絕（fail-closed）。',
  cliAskExpired: '已過期。',
  slashUsage: (name) =>
    name === 'approve'
      ? '用法：/approve <screenAskId> 或 /approve <askId|proposalId> <expectedScreenAskId>'
      : '用法：/deny <askId|proposalId|screenAskId> [expectedScreenAskId]',
  slashRequireScreenAskId: (cmdName, id, screenAskId, preview) =>
    [
      `為防止批准已變更的命令，依 ID 執行 \`/${cmdName}\` 時必須攜帶精確的 \`screenAskId\`。`,
      `- 目前待審批動作：${preview}`,
      `- 確認指令：\`/${cmdName} ${id} ${screenAskId}\`（或 \`/${cmdName} ${screenAskId}\`）`
    ].join('\n'),
  slashAllowedCli: (tool, screenAskId) => `已允許 **${tool}**（\`${screenAskId}\`）。`,
  slashDeniedCli: (tool, screenAskId) => `已拒絕 **${tool}**（\`${screenAskId}\`）。`,
  slashApprovedProposal: (shortId) => `已批准治理提案 \`${shortId}\`。`,
  slashRejectedProposal: (shortId) => `已拒絕治理提案 \`${shortId}\`。`,
  slashNoMatchingApproval: (selector) => `找不到符合 "${selector}" 的待審批項目。`,
  slashApprovalFailed: '審批處理失敗。'
}

export function imExternalCliCopy(locale: ImBridgeLocale = 'en'): ImExternalCliCopy {
  if (locale === 'zh') {
    return ZH_CLI_COPY
  }
  if (locale === 'zh-Hant') {
    return ZH_HANT_CLI_COPY
  }
  return EN_CLI_COPY
}
